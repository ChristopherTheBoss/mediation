//! One JSON request and response per line over the parent's private stdio pipes.
//! stdout is protocol-only; diagnostics belong on stderr.
use anyhow::{Context, Result, bail};
use mumedia_library::service::Service;
use mumedia_library::watch::FolderWatcher;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};

const MAX_REQUEST_BYTES: u64 = 16 * 1024 * 1024;

type Output = Arc<Mutex<io::Stdout>>;
fn send(output: &Output, value: &Value) -> Result<()> {
    // Responses and background notifications must never interleave JSON lines.
    let mut output = output
        .lock()
        .map_err(|_| anyhow::anyhow!("Backend output lock failed"))?;
    serde_json::to_writer(&mut *output, value)?;
    writeln!(output)?;
    output.flush()?;
    Ok(())
}

#[derive(Deserialize)]
struct Request {
    id: u64,
    method: String,
    #[serde(default)]
    params: Value,
}

fn run() -> Result<()> {
    let mut arguments = std::env::args_os().skip(1);
    if arguments.next().as_deref() != Some(std::ffi::OsStr::new("--data-dir")) {
        bail!("Usage: mumedia-library --data-dir <directory>");
    }
    let directory = PathBuf::from(arguments.next().context("Missing library data directory")?);
    let watch_folders = match arguments.next() {
        None => false,
        Some(flag) if flag == "--watch-folders" && arguments.next().is_none() => true,
        _ => bail!("Unexpected backend argument"),
    };
    let service = Service::open(&directory).context("Could not open µmedia library")?;
    let stdin = io::stdin();
    let mut input = stdin.lock();
    let output = Arc::new(Mutex::new(io::stdout()));
    let mut folders = service.store.state()?.folders;
    let watcher = if watch_folders {
        let events = output.clone();
        let watcher = FolderWatcher::start(directory.clone(), move |change| {
            let _ = send(&events, &json!({"event":"library.changed","value":change}));
        })?;
        watcher.set_folders(folders.clone())?;
        Some(watcher)
    } else {
        None
    };
    loop {
        let mut line = Vec::new();
        let length = input
            .by_ref()
            .take(MAX_REQUEST_BYTES + 1)
            .read_until(b'\n', &mut line)?;
        if length == 0 {
            break;
        } // Parent closed: dropping Service closes SQLite.
        if line.len() as u64 > MAX_REQUEST_BYTES {
            send(
                &output,
                &json!({"id":null,"ok":false,"error":"Backend request is too large"}),
            )?;
            break;
        }
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let (response, shutdown) = match serde_json::from_slice::<Request>(&line) {
            Ok(request) => {
                let result = service.dispatch(&request.method, request.params);
                let shutdown = request.method == "shutdown" && result.is_ok();
                let response = match result {
                    Ok(value) => json!({"id":request.id,"ok":true,"value":value}),
                    Err(error) => json!({"id":request.id,"ok":false,"error":format!("{error:#}")}),
                };
                (response, shutdown)
            }
            Err(error) => (
                json!({"id":null,"ok":false,"error":format!("Invalid backend request: {error}")}),
                false,
            ),
        };
        if let Some(watcher) = &watcher {
            let next = service.store.state()?.folders;
            if next != folders {
                watcher.set_folders(next.clone())?;
                folders = next;
            }
        }
        send(&output, &response)?;
        if shutdown {
            break;
        }
    }
    Ok(())
}

fn main() {
    if let Err(error) = run() {
        eprintln!("{error:#}");
        std::process::exit(1);
    }
}
