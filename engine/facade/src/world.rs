//! The household's records as the web app holds them.

use hfi_calc::budget::{BudgetSettings, PlannedCost, Target};
use hfi_calc::cashflow::{CashSettings, Schedule};
use hfi_calc::guidance::{AlertState, GuidanceSettings};
use hfi_calc::plan::{Bucket, DebtTerms, PlanSettings};
use hfi_calc::retirement::RetirementPlan;
use hfi_calc::scenario::Scenario;
use hfi_calc::wealth::{Asset, Assumptions, Flow, Valuation};
use hfi_calc::Household;
use hfi_ledger::{Account, Txn};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Baseline {
    pub from_month: String,
    pub amount: i64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct World {
    pub today: String,
    pub month: String,
    pub accounts: Vec<Account>,
    pub txns: Vec<Txn>,
    pub household: Household,
    pub targets: Vec<Target>,
    pub planned: Vec<PlannedCost>,
    pub budget_settings: BudgetSettings,
    pub baselines: Vec<Baseline>,
    pub schedules: Vec<Schedule>,
    pub done: Vec<(String, String)>,
    pub cash_settings: CashSettings,
    pub buckets: Vec<Bucket>,
    pub debt_terms: Vec<DebtTerms>,
    pub plan_settings: PlanSettings,
    pub assets: Vec<Asset>,
    pub valuations: Vec<Valuation>,
    pub flows: Vec<Flow>,
    pub assumptions: Assumptions,
    pub scenarios: Vec<Scenario>,
    pub retirement: RetirementPlan,
    pub guidance: GuidanceSettings,
    pub alerts: Vec<AlertState>,
}

fn get<T: serde::de::DeserializeOwned>(v: &Value) -> Result<T, String> {
    serde_json::from_value(v.clone()).map_err(|_| "The record has a field of the wrong kind".into())
}

/// The engine's own rules, applied before anything is saved.
pub fn validate(kind: &str, v: &Value) -> Result<(), String> {
    use hfi_calc::model::*;
    let s = |r: Result<(), &'static str>| r.map_err(String::from);
    match kind {
        "account" => s(get::<Account>(v)?.validate()),
        "txn" => s(get::<Txn>(v)?.validate()),
        "person" => s(get::<Person>(v)?.validate()),
        "job" => s(get::<Job>(v)?.validate()),
        "paycheck" => s(get::<Paycheck>(v)?.validate()),
        "taxItem" => s(get::<TaxItem>(v)?.validate()),
        "preferences" => s(get::<Preferences>(v)?.validate()),
        "taxProfile" => s(get::<TaxProfile>(v)?.validate()),
        "planned" => s(get::<PlannedCost>(v)?.validate()),
        "budgetSettings" => s(get::<BudgetSettings>(v)?.validate()),
        "schedule" => s(get::<Schedule>(v)?.validate()),
        "bucket" => s(get::<Bucket>(v)?.validate()),
        "debtTerms" => s(get::<DebtTerms>(v)?.validate()),
        "planSettings" => s(get::<PlanSettings>(v)?.validate()),
        "assumptions" => s(get::<Assumptions>(v)?.validate()),
        "scenario" => s(get::<Scenario>(v)?.validate()),
        "retirement" => s(get::<RetirementPlan>(v)?.validate()),
        _ => Ok(()),
    }
}
