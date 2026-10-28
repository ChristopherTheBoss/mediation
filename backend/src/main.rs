//! One JSON request and response per line over the parent's private stdio pipes.
//! stdout is protocol-only; diagnostics belong on stderr.
use anyhow::{Context, Result, bail};
use mumedia_library::service::Service;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    io::{self, BufRead, Read, Write},
    path::PathBuf,
};

const MAX_REQUEST_BYTES: u64 = 16 * 1024 * 1024;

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
    if arguments.next().is_some() {
        bail!("Unexpected backend argument");
    }
    let service = Service::open(&directory).context("Could not open µmedia library")?;
    let stdin = io::stdin();
    let mut input = stdin.lock();
    let stdout = io::stdout();
    let mut output = stdout.lock();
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
            writeln!(
                output,
                "{}",
                json!({"id":null,"ok":false,"error":"Backend request is too large"})
            )?;
            output.flush()?;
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
        serde_json::to_writer(&mut output, &response)?;
        writeln!(output)?;
        output.flush()?;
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
