use crate::model::{Kind, OfferRow};
use serde_json::Value;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

#[derive(Debug, Clone, PartialEq)]
pub enum WorkerResult {
    Ok { offers: Vec<OfferRow>, errors: Vec<String>, lines_ok: Option<Vec<String>> },
    Failed(String), // mensagem pronta pra tela
}

const UV_MISSING: &str = "Não achei o uv. Instale com: curl -LsSf https://astral.sh/uv/install.sh | sh";

static WORKER_DIR: OnceLock<PathBuf> = OnceLock::new();

/// Task 9/15 chama isto com a pasta de resources do Tauri.
pub fn set_worker_dir(p: PathBuf) {
    let _ = WORKER_DIR.set(p);
}

fn worker_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("VIAGENS_WORKER_DIR") {
        return Some(d.into());
    }
    if let Some(d) = WORKER_DIR.get() {
        return Some(d.clone());
    }
    #[cfg(debug_assertions)]
    return Some(Path::new(env!("CARGO_MANIFEST_DIR")).join("../worker"));
    #[cfg(not(debug_assertions))]
    None
}

pub fn find_uv() -> Option<PathBuf> {
    let mut fixed: Vec<PathBuf> = vec![];
    if let Some(h) = std::env::var_os("HOME") {
        fixed.push(Path::new(&h).join(".local/bin/uv"));
    }
    fixed.push("/opt/homebrew/bin/uv".into());
    fixed.push("/usr/local/bin/uv".into());
    find_uv_in(&fixed, std::env::var_os("PATH"))
}

fn find_uv_in(fixed: &[PathBuf], path: Option<OsString>) -> Option<PathBuf> {
    let from_path = path.into_iter().flat_map(|p| std::env::split_paths(&p).collect::<Vec<_>>()).map(|d| d.join("uv"));
    fixed.iter().cloned().chain(from_path).find(|p| p.is_file())
}

pub async fn run(kind: Kind, input: &Value, timeout: Duration) -> WorkerResult {
    let uv = std::env::var_os("VIAGENS_UV").map(PathBuf::from).or_else(find_uv);
    run_in(worker_dir().as_deref(), uv.as_deref(), kind, input, timeout).await
}

async fn run_in(dir: Option<&Path>, uv: Option<&Path>, kind: Kind, input: &Value, timeout: Duration) -> WorkerResult {
    let Some(uv) = uv else { return WorkerResult::Failed(UV_MISSING.into()) };
    let Some(dir) = dir.filter(|d| d.is_dir()) else {
        return WorkerResult::Failed("Não achei os buscadores do app (pasta worker)".into());
    };
    let script = dir.join(match kind {
        Kind::Flight => "flights.py",
        Kind::Cruise => "cruises.py",
        Kind::Hotel => "hotels.py",
    });
    let mut child = match Command::new(uv)
        .args(["run", "--quiet"])
        .arg(&script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .process_group(0) // uv roda o python como filho; matamos o grupo todo no timeout
        .spawn()
    {
        Ok(c) => c,
        Err(e) => return WorkerResult::Failed(format!("Não consegui iniciar o buscador: {e}")),
    };
    let pgid = child.id();
    let mut stdin = child.stdin.take().unwrap();
    let (mut out, mut err) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let payload = input.to_string();
    let work = async {
        let (mut o, mut e) = (Vec::new(), Vec::new());
        let write = async {
            let _ = stdin.write_all(payload.as_bytes()).await; // filho pode morrer antes de ler
            drop(stdin);
        };
        let (_, _, _, status) = tokio::join!(write, out.read_to_end(&mut o), err.read_to_end(&mut e), child.wait());
        (status, o, e)
    };
    let res = tokio::time::timeout(timeout, work).await;
    let (status, stdout, stderr) = match res {
        Ok((Ok(s), o, e)) => (s, o, e),
        Ok((Err(e), _, _)) => return WorkerResult::Failed(format!("Não consegui iniciar o buscador: {e}")),
        Err(_) => {
            if let Some(p) = pgid {
                unsafe { libc::killpg(p as i32, libc::SIGKILL) };
            }
            let _ = child.kill().await; // colhe o processo
            return WorkerResult::Failed(format!(
                "Demorou demais (mais de {} s). Tente de novo mais tarde.",
                timeout.as_secs()
            ));
        }
    };
    let stderr = String::from_utf8_lossy(&stderr);
    if !status.success() {
        let last = stderr.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("sem detalhes");
        eprintln!("[worker] stderr:\n{stderr}");
        return WorkerResult::Failed(format!(
            "O buscador de {} quebrou: {last}",
            match kind { Kind::Flight => "passagem", Kind::Cruise => "cruzeiro", Kind::Hotel => "hospedagem" }
        ));
    }
    if !stderr.trim().is_empty() {
        eprintln!("[worker] stderr:\n{stderr}");
    }
    parse(kind, &stdout)
}

fn parse(kind: Kind, stdout: &[u8]) -> WorkerResult {
    let invalid = || WorkerResult::Failed("O buscador devolveu uma resposta inválida.".into());
    let Ok(v) = serde_json::from_slice::<Value>(stdout) else { return invalid() };
    if v["ok"] != true {
        let msg = v["error"].as_str().unwrap_or("erro desconhecido");
        return WorkerResult::Failed(format!("O buscador falhou: {msg}"));
    }
    let key = if kind == Kind::Flight { "offers" } else { "options" };
    let Some(items) = v[key].as_array() else { return invalid() };
    let strs = |k: &str| -> Option<Vec<String>> {
        v[k].as_array().map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect())
    };
    WorkerResult::Ok {
        offers: items.iter().map(|o| to_row(kind, o)).collect(),
        errors: strs("errors").unwrap_or_default(),
        lines_ok: strs("lines_ok"),
    }
}

fn to_row(kind: Kind, o: &Value) -> OfferRow {
    let int = |k: &str| o[k].as_f64().map(|f| f.round() as i64);
    let s = |k: &str| o[k].as_str().unwrap_or("?");
    let (summary, price_total) = match kind {
        Kind::Flight => {
            let stops = match o["stops"].as_i64().unwrap_or(0) {
                0 => "direto".to_string(),
                1 => "1 parada".to_string(),
                n => format!("{n} paradas"),
            };
            (format!("{} · {stops}", s("airline")), int("price_total"))
        },
        Kind::Cruise => (format!("{} · {}", s("ship"), s("cabin")), None), // cruzeiro: só por pessoa
        Kind::Hotel => (s("name").to_string(), int("price_total")), // price_pp = por noite
    };
    OfferRow {
        option_key: o["option_key"].as_str().map(String::from),
        price_pp: int("price_pp"),
        price_total,
        summary,
        details: o.clone(),
        link: o["link"].as_str().map(String::from),
        sold_out: o["sold_out"].as_bool().unwrap_or(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fx(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)
    }
    async fn go(dir: &str, kind: Kind, secs: u64) -> WorkerResult {
        let shim = fx("uv-shim.sh");
        run_in(Some(&fx(dir)), Some(&shim), kind, &json!({"q": 7}), Duration::from_secs(secs)).await
    }
    fn failed(r: WorkerResult) -> String {
        match r {
            WorkerResult::Failed(m) => m,
            other => panic!("esperava Failed, veio {other:?}"),
        }
    }

    #[tokio::test]
    async fn flights_ok() {
        let WorkerResult::Ok { offers, errors, lines_ok } = go("ok", Kind::Flight, 10).await else { panic!() };
        assert_eq!(errors, vec!["e1"]);
        assert_eq!(lines_ok, None);
        assert_eq!(offers.len(), 1);
        let o = &offers[0];
        assert_eq!((o.price_pp, o.price_total), (Some(1000), Some(2000)));
        assert_eq!(o.summary, "Gol · direto");
        assert_eq!(o.option_key.as_deref(), Some("k1"));
        assert_eq!(o.details["echo"], 7); // stdin chegou
        assert!(!o.sold_out);
    }

    #[tokio::test]
    async fn cruises_ok() {
        let WorkerResult::Ok { offers, lines_ok, .. } = go("ok", Kind::Cruise, 10).await else { panic!() };
        assert_eq!(lines_ok, Some(vec!["MSC".into()]));
        let o = &offers[0];
        assert_eq!((o.price_pp, o.price_total, o.sold_out), (Some(3500), None, true));
        assert_eq!(o.summary, "MSC Musica · Interna");
        assert_eq!(o.link, None);
    }

    #[tokio::test]
    async fn hotels_ok() {
        let WorkerResult::Ok { offers, lines_ok, .. } = go("ok", Kind::Hotel, 10).await else { panic!() };
        assert_eq!(lines_ok, None);
        let o = &offers[0];
        assert_eq!((o.price_pp, o.price_total, o.sold_out), (Some(412), Some(2884), false));
        assert_eq!(o.summary, "Hotel Clásico Palermo");
        assert_eq!(o.option_key.as_deref(), Some("hotel|Hotel Clásico Palermo|2027-04-21|7"));
        assert!(failed(go("crash", Kind::Hotel, 10).await).starts_with("O buscador de hospedagem quebrou"));
    }

    #[tokio::test]
    async fn crash_mostra_ultima_linha_do_stderr() {
        let m = failed(go("crash", Kind::Flight, 10).await);
        assert_eq!(m, "O buscador de passagem quebrou: ValueError: boom");
    }

    #[tokio::test]
    async fn saida_vazia_ou_invalida() {
        assert!(failed(go("empty", Kind::Flight, 10).await).contains("resposta inválida"));
        assert!(failed(go("badjson", Kind::Cruise, 10).await).contains("resposta inválida"));
    }

    #[tokio::test]
    async fn timeout_mata_o_processo() {
        let t = std::time::Instant::now();
        let m = failed(go("sleep", Kind::Flight, 1).await);
        assert!(m.starts_with("Demorou demais (mais de 1 s)"), "{m}");
        assert!(t.elapsed() < Duration::from_secs(4));
    }

    fn alive(pid: i32) -> bool {
        unsafe { libc::kill(pid, 0) == 0 }
    }

    #[tokio::test]
    async fn timeout_mata_o_neto() {
        let pidfile = std::env::temp_dir().join(format!("viagens-grandchild-{}", std::process::id()));
        let _ = std::fs::remove_file(&pidfile);
        let dir = std::env::temp_dir().join(format!("viagens-gc-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("flights.py"),
            format!(
                "import subprocess, time\np = subprocess.Popen(['sleep', '30'])\nopen({:?}, 'w').write(str(p.pid))\ntime.sleep(30)\n",
                pidfile.to_str().unwrap()
            ),
        )
        .unwrap();
        let r = run_in(Some(&dir), Some(&fx("uv-shim.sh")), Kind::Flight, &json!({}), Duration::from_secs(1)).await;
        assert!(failed(r).starts_with("Demorou demais"));
        let pid: i32 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
        // o neto vira zumbi/ órfão reaped pelo init; dá um instante pro kernel limpar
        for _ in 0..20 {
            if !alive(pid) { break; }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(!alive(pid), "neto {pid} ainda vivo");
        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_file(pidfile);
    }

    #[tokio::test]
    async fn run_sem_uv_ou_sem_pasta() {
        let r = run_in(Some(&fx("ok")), None, Kind::Flight, &json!({}), Duration::from_secs(1)).await;
        assert_eq!(r, WorkerResult::Failed(UV_MISSING.into()));
        let shim = fx("uv-shim.sh");
        let r = run_in(Some(&fx("nao-existe")), Some(&shim), Kind::Flight, &json!({}), Duration::from_secs(1)).await;
        assert_eq!(r, WorkerResult::Failed("Não achei os buscadores do app (pasta worker)".into()));
    }

    #[tokio::test]
    async fn stderr_enorme_nao_trava() {
        assert!(matches!(go("flood", Kind::Flight, 10).await, WorkerResult::Ok { .. }));
    }

    #[tokio::test]
    async fn crash_de_cruzeiro() {
        assert!(failed(go("crash", Kind::Cruise, 10).await).starts_with("O buscador de cruzeiro quebrou"));
    }

    #[test]
    fn uv_ausente() {
        let fake = [PathBuf::from("/nao/existe/uv")];
        assert_eq!(find_uv_in(&fake, Some("".into())), None);
        assert_eq!(find_uv_in(&fake, None), None);
        assert!(UV_MISSING.starts_with("Não achei o uv. Instale com: curl -LsSf"));
        // PATH com o shim renomeado como `uv` é achado
        let d = std::env::temp_dir().join(format!("uvt{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("uv"), "").unwrap();
        assert_eq!(find_uv_in(&fake, Some(d.clone().into())), Some(d.join("uv")));
        std::fs::remove_dir_all(d).unwrap();
    }
}
