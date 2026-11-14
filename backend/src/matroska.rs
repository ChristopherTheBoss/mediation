//! Edit Matroska tags in a staged copy with MKVToolNix, without remuxing.
use crate::models::MediaTags;
use anyhow::{Context, Result, bail, ensure};
use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use xmltree::{Element, XMLNode};

pub(crate) struct Tools {
    extract: PathBuf,
    edit: PathBuf,
}

impl Tools {
    pub(crate) fn find() -> Option<Self> {
        let portable = env::current_exe()
            .ok()
            .and_then(|exe| Some(exe.parent()?.join("mkvtoolnix")));
        let installed =
            env::var_os("ProgramFiles").map(|root| PathBuf::from(root).join("MKVToolNix"));
        let path = env::var_os("PATH");
        let suffix = env::consts::EXE_SUFFIX;
        [portable, installed]
            .into_iter()
            .flatten()
            .chain(path.iter().flat_map(env::split_paths))
            .find_map(|directory| {
                let extract = directory.join(format!("mkvextract{suffix}"));
                let edit = directory.join(format!("mkvpropedit{suffix}"));
                (extract.is_file() && edit.is_file()).then_some(Self { extract, edit })
            })
    }

    pub(crate) fn write_tags(
        &self,
        file: &Path,
        before: &MediaTags,
        desired: &MediaTags,
    ) -> Result<()> {
        let directory =
            tempfile::tempdir_in(file.parent().context("Missing Matroska file directory")?)?;
        let xml = directory.path().join("tags.xml");
        run(&mut Command::new(&self.extract).arg(file).arg("tags").arg(&xml))?;
        let mut bytes = Vec::new();
        match fs::File::open(&xml) {
            Ok(input) => {
                input.take(16 * 1024 * 1024 + 1).read_to_end(&mut bytes)?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        ensure!(
            bytes.len() <= 16 * 1024 * 1024,
            "Matroska tag XML is too large to edit safely"
        );
        let mut tags = if bytes.is_empty() {
            Element::new("Tags")
        } else {
            Element::parse(bytes.as_slice()).context("Could not read Matroska tag XML")?
        };
        ensure!(tags.name == "Tags", "Unexpected Matroska tag XML");

        let title_changed = before.title != desired.title;
        let mut tags_changed = false;
        if title_changed {
            tags_changed |= replace_simple(&mut tags, &["TITLE"], None)?;
        }
        for (keys, old, new) in [
            (
                &["ARTIST"][..],
                before.artist.as_deref(),
                desired.artist.as_deref(),
            ),
            (
                &["GENRE"],
                before.genre.as_deref(),
                desired.genre.as_deref(),
            ),
            (
                &["COMMENT"],
                before.comment.as_deref(),
                desired.comment.as_deref(),
            ),
            (
                &["DESCRIPTION", "SYNOPSIS"],
                before.description.as_deref(),
                desired.description.as_deref(),
            ),
        ] {
            if old != new {
                tags_changed |= replace_simple(&mut tags, keys, new)?;
            }
        }
        if before.year != desired.year {
            let year = desired.year.map(|year| format!("{year:04}"));
            tags_changed |= replace_simple(
                &mut tags,
                &["DATE_RELEASED", "DATE_RELEASE", "DATE", "YEAR"],
                year.as_deref(),
            )?;
        }

        let mut edit = Command::new(&self.edit);
        edit.arg(file);
        if title_changed {
            edit.args(["--edit", "info"]);
            if let Some(title) = &desired.title {
                edit.arg("--set").arg(format!("title={title}"));
            } else {
                edit.args(["--delete", "title"]);
            }
        }
        if tags_changed {
            let has_tags = tags
                .children
                .iter()
                .filter_map(XMLNode::as_element)
                .any(|child| child.name == "Tag");
            let mut spec = std::ffi::OsString::from("all:");
            if has_tags {
                let mut output = fs::File::create(&xml)?;
                tags.write(&mut output)
                    .context("Could not serialize Matroska tags")?;
                output.flush()?;
                spec.push(&xml);
            }
            edit.arg("--tags").arg(spec);
        }
        if title_changed || tags_changed {
            run(&mut edit)?;
        }
        Ok(())
    }
}

fn run(command: &mut Command) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let output = command
        .stdin(Stdio::null())
        .output()
        .context("Could not run MKVToolNix")?;
    if !output.status.success() {
        let diagnostic = if output.stderr.is_empty() {
            &output.stdout
        } else {
            &output.stderr
        };
        let message: String = String::from_utf8_lossy(diagnostic)
            .chars()
            .take(400)
            .collect();
        bail!(
            "MKVToolNix could not safely edit the file: {}",
            message.trim()
        );
    }
    Ok(())
}

fn text(node: &Element, key: &str) -> Option<String> {
    Some(node.get_child(key)?.get_text()?.into_owned())
}

fn movie_tag(node: &Element) -> bool {
    node.name == "Tag"
        && node.get_child("Targets").is_none_or(|targets| {
            text(targets, "TargetTypeValue").is_none_or(|value| value.trim() == "50")
                && !targets
                    .children
                    .iter()
                    .filter_map(XMLNode::as_element)
                    .any(|target| target.name.ends_with("UID"))
        })
}

fn with_text(name: &str, value: &str) -> Element {
    let mut node = Element::new(name);
    node.children.push(XMLNode::Text(value.to_owned()));
    node
}

fn replace_simple(tags: &mut Element, keys: &[&str], value: Option<&str>) -> Result<bool> {
    let matches = |child: &XMLNode| {
        child.as_element().is_some_and(|simple| {
            simple.name == "Simple"
                && text(simple, "Name")
                    .is_some_and(|name| keys.iter().any(|key| name.eq_ignore_ascii_case(key)))
        })
    };
    let mut changed = false;
    for node in tags
        .children
        .iter_mut()
        .filter_map(XMLNode::as_mut_element)
        .filter(|node| movie_tag(node))
    {
        for simple in node
            .children
            .iter()
            .filter(|child| matches(child))
            .filter_map(XMLNode::as_element)
        {
            ensure!(
                simple.get_child("Simple").is_none()
                    && simple.get_child("Binary").is_none()
                    && ["TagLanguage", "TagLanguageIETF"]
                        .iter()
                        .all(|key| text(simple, key).is_none_or(|lang| lang.trim() == "und")),
                "Matroska tag {} contains nested, binary, or language-specific data",
                keys[0]
            );
        }
        let length = node.children.len();
        node.children.retain(|child| !matches(child));
        changed |= length != node.children.len();
    }
    if changed {
        tags.children.retain(|child| {
            !child
                .as_element()
                .is_some_and(|node| movie_tag(node) && node.get_child("Simple").is_none())
        });
    }
    if let Some(value) = value {
        let mut simple = Element::new("Simple");
        simple
            .children
            .push(XMLNode::Element(with_text("Name", keys[0])));
        simple
            .children
            .push(XMLNode::Element(with_text("String", value)));
        if let Some(group) = tags
            .children
            .iter_mut()
            .filter_map(XMLNode::as_mut_element)
            .find(|node| movie_tag(node))
        {
            group.children.push(XMLNode::Element(simple));
        } else {
            let mut group = Element::new("Tag");
            group
                .children
                .push(XMLNode::Element(Element::new("Targets")));
            group.children.push(XMLNode::Element(simple));
            tags.children.push(XMLNode::Element(group));
        }
        changed = true;
    }
    Ok(changed)
}
