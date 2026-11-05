//! Windows notifications are hints to reconcile paths, never direct database writes.
use anyhow::Result;
use serde::Serialize;

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub paths: Vec<String>,
    pub overflow: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

#[cfg(windows)]
mod native {
    use super::*;
    use crate::paths;
    use anyhow::{Context, anyhow};
    use notify::{Config, Event, EventKind, ReadDirectoryChangesWatcher, RecursiveMode, Watcher};
    use std::{
        collections::{BTreeMap, BTreeSet},
        path::{Path, PathBuf},
        sync::{
            Arc,
            atomic::{AtomicBool, Ordering},
            mpsc::{self, Receiver, SyncSender},
        },
        thread::{self, JoinHandle},
        time::{Duration, Instant},
    };

    enum Message {
        Folders(Vec<String>, mpsc::SyncSender<()>),
        Event(notify::Result<Event>),
        Stop,
    }

    pub struct FolderWatcher {
        sender: SyncSender<Message>,
        thread: Option<JoinHandle<()>>,
    }

    impl FolderWatcher {
        pub fn start(excluded: PathBuf, emit: impl Fn(Change) + Send + 'static) -> Result<Self> {
            let (sender, receiver) = mpsc::sync_channel(1024);
            let events = sender.clone();
            let overflow = Arc::new(AtomicBool::new(false));
            let dropped = overflow.clone();
            let (ready, started) = mpsc::sync_channel(1);
            let thread = thread::Builder::new()
                .name("library folders".into())
                .spawn(move || {
                    // This backend calls Win32 ReadDirectoryChangesW, not a polling watcher.
                    match ReadDirectoryChangesWatcher::new(
                        move |event| {
                            if matches!(
                                events.try_send(Message::Event(event)),
                                Err(mpsc::TrySendError::Full(_))
                            ) {
                                dropped.store(true, Ordering::Release);
                            }
                        },
                        Config::default(),
                    ) {
                        Ok(watcher) => {
                            let _ = ready.send(Ok(()));
                            run(watcher, receiver, excluded, overflow, emit);
                        }
                        Err(error) => {
                            let _ = ready.send(Err(error.to_string()));
                        }
                    }
                })?;
            started
                .recv()
                .context("Could not start library watcher")?
                .map_err(|error| anyhow!(error))?;
            Ok(Self {
                sender,
                thread: Some(thread),
            })
        }

        pub fn set_folders(&self, folders: Vec<String>) -> Result<()> {
            let (ready, started) = mpsc::sync_channel(1);
            self.sender
                .send(Message::Folders(folders, ready))
                .context("Library watcher stopped")?;
            started
                .recv()
                .context("Library watcher stopped before attaching folders")?;
            Ok(())
        }
    }

    impl Drop for FolderWatcher {
        fn drop(&mut self) {
            let _ = self.sender.send(Message::Stop);
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    fn roots(folders: Vec<String>) -> Vec<String> {
        let mut folders: Vec<_> = folders
            .into_iter()
            .map(|path| paths::display(&paths::absolute(Path::new(&path))))
            .collect();
        folders.sort_by_key(|path| {
            (
                Path::new(path).components().count(),
                paths::key(Path::new(path)),
            )
        });
        let mut result: Vec<String> = Vec::new();
        for folder in folders {
            if !result.iter().any(|root| paths::contains(root, &folder)) {
                result.push(folder);
            }
        }
        result
    }

    // A root watcher does not report renaming/deleting the root itself. Watch its
    // parent too, or the nearest accessible ancestor while a root is missing.
    fn plan(roots: &[String]) -> BTreeMap<String, (PathBuf, RecursiveMode)> {
        let mut result = BTreeMap::new();
        for root in roots {
            let root = Path::new(root);
            if root.is_dir() {
                result.insert(
                    paths::key(root),
                    (root.to_path_buf(), RecursiveMode::Recursive),
                );
            }
            let mut parent = root.parent();
            while let Some(path) = parent {
                if path.is_dir() {
                    result
                        .entry(paths::key(path))
                        .or_insert((path.to_path_buf(), RecursiveMode::NonRecursive));
                    break;
                }
                parent = path.parent();
            }
        }
        result
    }

    fn attach(
        watcher: &mut ReadDirectoryChangesWatcher,
        roots: &[String],
        active: &mut BTreeMap<String, (PathBuf, RecursiveMode)>,
        warnings: &mut BTreeSet<String>,
        emit: &impl Fn(Change),
    ) -> bool {
        let desired = plan(roots);
        let obsolete: Vec<_> = active
            .iter()
            .filter(|(key, entry)| desired.get(*key).is_none_or(|next| next.1 != entry.1))
            .map(|(key, _)| key.clone())
            .collect();
        for key in obsolete {
            if let Some((path, _)) = active.remove(&key) {
                let _ = watcher.unwatch(&path);
            }
        }
        let mut added = false;
        for (key, (path, mode)) in desired {
            if active.contains_key(&key) {
                continue;
            }
            match watcher.watch(&path, mode) {
                Ok(()) => {
                    active.insert(key.clone(), (path, mode));
                    warnings.remove(&key);
                    added = true;
                }
                Err(error) => {
                    if warnings.insert(key) {
                        emit(Change {
                            warning: Some(format!("Could not monitor {}: {error}", path.display())),
                            ..Default::default()
                        });
                    }
                }
            }
        }
        if added && !roots.is_empty() {
            emit(Change {
                paths: roots.to_vec(),
                ..Default::default()
            });
        }
        // Retry only inaccessible/offline watches, not the contents of healthy folders.
        roots
            .iter()
            .any(|root| !active.contains_key(&paths::key(Path::new(root))))
            || plan(roots).keys().any(|key| !active.contains_key(key))
    }

    fn run(
        mut watcher: ReadDirectoryChangesWatcher,
        receiver: Receiver<Message>,
        excluded: PathBuf,
        overflow: Arc<AtomicBool>,
        emit: impl Fn(Change),
    ) {
        let excluded = paths::display(&paths::absolute(&excluded));
        let mut configured = Vec::<String>::new();
        let mut active = BTreeMap::new();
        let mut warnings = BTreeSet::new();
        let mut retry = false;
        let mut retry_at = Instant::now();
        loop {
            // Unrelated parent-directory activity must not postpone reconnects.
            if retry && Instant::now() >= retry_at {
                retry = attach(&mut watcher, &configured, &mut active, &mut warnings, &emit);
                retry_at = Instant::now() + Duration::from_secs(5);
            }
            let message = if retry {
                match receiver.recv_timeout(retry_at.saturating_duration_since(Instant::now())) {
                    Ok(message) => message,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(_) => break,
                }
            } else {
                match receiver.recv() {
                    Ok(message) => message,
                    Err(_) => break,
                }
            };
            match message {
                Message::Stop => break,
                Message::Folders(folders, ready) => {
                    configured = roots(folders);
                    retry = attach(&mut watcher, &configured, &mut active, &mut warnings, &emit);
                    let _ = ready.send(());
                }
                Message::Event(Ok(event)) => {
                    if matches!(event.kind, EventKind::Access(_)) {
                        continue;
                    }
                    if event.need_rescan() {
                        emit(Change {
                            paths: configured.clone(),
                            overflow: true,
                            warning: None,
                        });
                        continue;
                    }
                    let mut changed = BTreeSet::new();
                    let mut parent_changed = false;
                    for path in event.paths {
                        let path = paths::display(&paths::absolute(&path));
                        if paths::contains(&excluded, &path) {
                            continue;
                        }
                        for root in &configured {
                            if paths::contains(root, &path) {
                                changed.insert(path.clone());
                            }
                            if paths::contains(&path, root) {
                                changed.insert(root.clone());
                                parent_changed = true;
                            }
                        }
                    }
                    if !changed.is_empty() {
                        emit(Change {
                            paths: changed.into_iter().collect(),
                            ..Default::default()
                        });
                    }
                    if parent_changed {
                        retry =
                            attach(&mut watcher, &configured, &mut active, &mut warnings, &emit);
                    }
                }
                Message::Event(Err(error)) => {
                    let affected: Vec<_> = active
                        .iter()
                        .filter(|(_, (path, _))| {
                            error.paths.is_empty()
                                || error.paths.iter().any(|failed| {
                                    paths::contains(&paths::display(failed), &paths::display(path))
                                        || paths::contains(
                                            &paths::display(path),
                                            &paths::display(failed),
                                        )
                                })
                        })
                        .map(|(key, _)| key.clone())
                        .collect();
                    for key in affected {
                        if let Some((path, _)) = active.remove(&key) {
                            let _ = watcher.unwatch(&path);
                        }
                    }
                    emit(Change {
                        paths: configured.clone(),
                        overflow: true,
                        warning: Some(format!("Library folder monitoring: {error}")),
                    });
                    retry = true;
                }
            }
            if overflow.swap(false, Ordering::AcqRel) {
                emit(Change {
                    paths: configured.clone(),
                    overflow: true,
                    warning: None,
                });
            }
        }
        // Unwatch waits for cancellation before releasing native buffers/handles.
        for (_, (path, _)) in active {
            let _ = watcher.unwatch(&path);
        }
    }
}

#[cfg(windows)]
pub use native::FolderWatcher;

#[cfg(not(windows))]
pub struct FolderWatcher;
#[cfg(not(windows))]
impl FolderWatcher {
    pub fn start(_: std::path::PathBuf, _: impl Fn(Change) + Send + 'static) -> Result<Self> {
        anyhow::bail!("Native folder monitoring is currently Windows-only")
    }
    pub fn set_folders(&self, _: Vec<String>) -> Result<()> {
        Ok(())
    }
}
