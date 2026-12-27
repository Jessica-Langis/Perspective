//! Versioned annual rule packs, compiled into the program. A year without a
//! pack produces no limit results at all.

use crate::model::Filing;
use serde::Deserialize;

#[derive(Clone, Debug, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Provenance {
    pub item: String,
    /// "verified" (official final source), "secondary" (unofficial copy or
    /// summary) or "estimated" (not published for the year).
    pub status: String,
    pub source: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RulePack {
    pub version: String,
    pub year: i64,
    pub verified_on: String,
    pub elective_deferral: i64,
    pub catch_up_50: i64,
    pub catch_up_60_63: i64,
    pub annual_additions: i64,
    pub compensation_limit: i64,
    pub roth_catch_up_wage_threshold: i64,
    pub hsa_self: i64,
    pub hsa_family: i64,
    pub hsa_catch_up_55: i64,
    pub dependent_care: i64,
    pub dependent_care_separate: i64,
    pub social_security_wage_base: i64,
    pub social_security_rate_bp: u32,
    pub additional_medicare_rate_bp: u32,
    pub additional_medicare_joint: i64,
    pub additional_medicare_separate: i64,
    pub additional_medicare_other: i64,
    pub additional_medicare_withholding: i64,
    pub health_fsa: i64,
    pub standard_deduction: ByFiling<i64>,
    /// (top of bracket, rate) for every bracket but the last.
    pub brackets: ByFiling<Vec<(i64, u32)>>,
    pub top_rate_bp: u32,
    pub capital_gain_zero: ByFiling<i64>,
    pub capital_gain_fifteen: ByFiling<i64>,
    pub child_credit: i64,
    pub child_credit_refundable: i64,
    pub other_dependent_credit: i64,
    pub child_credit_phaseout_joint: i64,
    pub child_credit_phaseout_other: i64,
    pub niit_rate_bp: u32,
    pub niit_joint: i64,
    pub niit_separate: i64,
    pub niit_other: i64,
    pub ira_limit: i64,
    pub ira_catch_up: i64,
    /// (start, width) of each phase-out range.
    pub roth_phaseout: ByFiling<(i64, i64)>,
    pub ira_deduction_phaseout: ByFiling<(i64, i64)>,
    pub ira_deduction_spouse_covered: (i64, i64),
    pub safe_harbor_current_bp: u32,
    pub safe_harbor_prior_bp: u32,
    pub safe_harbor_prior_high_bp: u32,
    pub safe_harbor_high_agi: i64,
    pub safe_harbor_high_agi_separate: i64,
    pub safe_harbor_minimum: i64,
    pub washington: crate::state::Washington,
    pub sources: Vec<String>,
    /// How far each group of figures can be relied on.
    pub provenance: Vec<Provenance>,
    pub not_covered: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ByFiling<T> {
    pub single: T,
    pub joint: T,
    pub separate: T,
    pub head: T,
}

impl<T> ByFiling<T> {
    pub fn get(&self, filing: Filing) -> Option<&T> {
        match filing {
            Filing::Unset => None,
            Filing::Single => Some(&self.single),
            Filing::Joint => Some(&self.joint),
            Filing::Separate => Some(&self.separate),
            Filing::Head => Some(&self.head),
        }
    }
}

const PACKS: &[&str] = &[include_str!("../rules/us-federal-2027.json")];

pub fn pack_for(year: i64) -> Option<RulePack> {
    PACKS
        .iter()
        .filter_map(|text| serde_json::from_str::<RulePack>(text).ok())
        .find(|p| p.year == year)
}

pub fn supported_years() -> Vec<i64> {
    PACKS
        .iter()
        .filter_map(|text| serde_json::from_str::<RulePack>(text).ok())
        .map(|p| p.year)
        .collect()
}

impl RulePack {
    /// Employee deferral limit for someone of this age at the end of the year.
    pub fn deferral_limit(&self, age: i64) -> i64 {
        self.elective_deferral
            + match age {
                60..=63 => self.catch_up_60_63,
                a if a >= 50 => self.catch_up_50,
                _ => 0,
            }
    }
}
