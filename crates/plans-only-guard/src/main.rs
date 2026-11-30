use std::process::{Command, ExitCode, ExitStatus};

use plans_only_guard::{Verdict, verdict};

const EXIT_NOT_PLANS_ONLY: u8 = 0;
const EXIT_PLANS_ONLY: u8 = 1;
const EXIT_ERROR: u8 = 2;

fn main() -> ExitCode {
    let raw: Vec<_> = std::env::args_os().skip(1).collect();
    let [base, head] = raw.as_slice() else {
        return Failure::Usage.report();
    };
    let (Some(base), Some(head)) = (base.to_str(), head.to_str()) else {
        return Failure::Usage.report();
    };

    let paths = match changed_paths(base, head) {
        Ok(paths) => paths,
        Err(failure) => return failure.report(),
    };

    match verdict(paths.iter().map(String::as_str)) {
        Verdict::Other => ExitCode::from(EXIT_NOT_PLANS_ONLY),
        Verdict::PlansOnly => {
            eprintln!(
                "plans-only-guard: {base}..{head} changes only docs/plans/; a plan-only branch is not a PR"
            );
            ExitCode::from(EXIT_PLANS_ONLY)
        }
    }
}

enum Failure {
    Usage,
    Spawn(std::io::Error),
    Diff { status: ExitStatus, stderr: Vec<u8> },
}

impl Failure {
    fn report(self) -> ExitCode {
        match self {
            Self::Usage => {
                eprintln!("plans-only-guard: usage: plans-only-guard <base> <head>");
            }
            Self::Spawn(error) => {
                eprintln!("plans-only-guard: cannot run git: {error}");
            }
            Self::Diff { status, stderr } => {
                let detail = String::from_utf8_lossy(&stderr);
                let code = status
                    .code()
                    .map_or_else(|| "signal".to_owned(), |code| code.to_string());
                eprintln!(
                    "plans-only-guard: git diff failed ({code}): {}",
                    detail.trim()
                );
            }
        }
        ExitCode::from(EXIT_ERROR)
    }
}

fn changed_paths(base: &str, head: &str) -> Result<Vec<String>, Failure> {
    let output = Command::new(git_program())
        .args([
            "diff",
            "--name-only",
            "--no-renames",
            "-z",
            "--end-of-options",
            base,
            head,
        ])
        .env("GIT_OPTIONAL_LOCKS", "0")
        .output()
        .map_err(Failure::Spawn)?;

    if !output.status.success() {
        return Err(Failure::Diff {
            status: output.status,
            stderr: output.stderr,
        });
    }

    Ok(output
        .stdout
        .split(|byte| *byte == 0)
        .filter(|path| !path.is_empty())
        .map(|path| String::from_utf8_lossy(path).into_owned())
        .collect())
}

fn git_program() -> &'static str {
    option_env!("PLANS_ONLY_GUARD_GIT").unwrap_or("git")
}
