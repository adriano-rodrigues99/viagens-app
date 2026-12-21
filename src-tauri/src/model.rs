use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Trip {
    #[serde(default)]
    pub id: i64, // ignorado no insert
    pub name: String,
    pub starts_on: Option<String>,
    pub ends_on: Option<String>,
    pub note: Option<String>,
    #[serde(default)]
    pub created_at: String,
    pub archived_at: Option<String>,
    /// Id da capa pronta ou `file:<caminho>`; só muda por set_trip_cover/set_trip_cover_photo.
    #[serde(default)]
    pub cover: Option<String>,
    /// Avisa quando o total da viagem ficar neste valor ou abaixo.
    #[serde(default)]
    pub limit_total: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Flight,
    Cruise,
    Hotel,
}

impl Kind {
    pub fn noun(self) -> &'static str {
        match self { Kind::Flight => "Passagem", Kind::Cruise => "Cruzeiro", Kind::Hotel => "Hospedagem" }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Monitor {
    #[serde(default)]
    pub id: i64, // ignorado no insert
    pub trip_id: Option<i64>,
    pub kind: Kind,
    pub title: String,
    pub params: Value,
    pub limit_pp: Option<i64>,
    #[serde(default)]
    pub paused: bool,
    /// Só muda por set_bought.
    #[serde(default)]
    pub bought: Option<Bought>,
}

impl Monitor {
    /// Entra nas rodadas: não pausado e, se comprado, só com uma reserva pra vigiar.
    pub fn watching(&self) -> bool {
        !self.paused && self.bought.as_ref().is_none_or(|b| b.option_key.is_some())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bought {
    #[serde(default)]
    pub at: String, // ignorado ao gravar
    pub paid_total: i64,
    /// Hospedagem: opção reservada que segue vigiada (avisa se ficar mais barata que o pago).
    pub option_key: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckStatus {
    Ok,
    Error,
    Empty,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Check {
    pub id: i64,
    pub monitor_id: i64,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub status: Option<CheckStatus>, // None = ainda rodando
    pub error: Option<String>,
    pub lines_ok: Option<Vec<String>>, // cruzeiro: linhas que responderam; None = todas (ou passagem)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OfferRow {
    pub option_key: Option<String>,
    pub price_pp: Option<i64>,
    pub price_total: Option<i64>,
    pub summary: String,
    pub details: Value,
    pub link: Option<String>,
    pub sold_out: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeKind {
    First,
    Down,
    Up,
    SoldOut,
    Back,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Change {
    pub id: Option<i64>, // None no insert
    pub monitor_id: i64,
    pub check_id: i64,
    pub option_key: Option<String>,
    pub kind: ChangeKind,
    pub old_pp: Option<i64>,
    pub new_pp: Option<i64>,
    pub at: String,
    pub notified_at: Option<String>, // preenchido no insert = já notificada (ex.: First silencioso)
}
