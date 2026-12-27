//! Contribution limits by person, employer and household; match; payroll taxes.

use crate::date::Date;
use crate::model::{Coverage, Filing, Household, Person, Plan, Relation, Tri};
use crate::rules::{pack_for, supported_years, RulePack};
use crate::schedule::{job_year, match_for, JobYear, Line};
use crate::{dollars, percent_of};
use serde::Serialize;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Ok,
    Near,
    /// The year is projected to exceed the limit.
    Over,
    /// Entered paychecks already exceed it.
    Exceeded,
    Incomplete,
    Unsupported,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LimitRow {
    pub who: String,
    pub name: String,
    pub to_date: i64,
    pub projected: i64,
    pub limit: Option<i64>,
    pub status: Status,
    pub over_date: Option<String>,
    pub excess: i64,
    pub note: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchRow {
    pub person: String,
    pub employer: String,
    /// Most the formula could pay on this year's pay.
    pub available: i64,
    /// Entered and projected match, plus any true-up.
    pub expected: i64,
    pub missed: i64,
    /// Extra that a true-up would add, when it is unknown whether one is paid.
    pub possible_true_up: i64,
    pub current_percent_bp: u32,
    pub suggested_percent_bp: Option<u32>,
    pub remaining_paychecks: usize,
    /// Share of employer money owned at year end; absent if not entered.
    pub vested_bp: Option<u32>,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum Severity {
    Now,
    Watch,
    Opportunity,
    Data,
}

#[derive(Clone, Debug, Serialize)]
pub struct Alert {
    pub severity: Severity,
    pub message: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub year: i64,
    pub supported: bool,
    pub supported_years: Vec<i64>,
    pub rule_version: String,
    pub verified_on: String,
    pub sources: Vec<String>,
    pub not_covered: Vec<String>,
    pub limits: Vec<LimitRow>,
    pub matches: Vec<MatchRow>,
    pub alerts: Vec<Alert>,
    pub assumptions: Vec<String>,
}

struct Check<'a> {
    warn_percent: u32,
    report: &'a mut Report,
}

impl Check<'_> {
    /// Adds a row and its alert. `dated` is (date, amount, entered) per pay.
    fn add(
        &mut self,
        who: &str,
        name: &str,
        limit: i64,
        mut dated: Vec<(i64, i64, bool)>,
        note: &str,
    ) {
        dated.sort_by_key(|d| d.0);
        let projected: i64 = dated.iter().map(|d| d.1).sum();
        let to_date: i64 = dated.iter().filter(|d| d.2).map(|d| d.1).sum();
        let mut running = 0;
        let over_date = dated.iter().find(|d| {
            running += d.1;
            running > limit
        });
        let status = if to_date > limit {
            Status::Exceeded
        } else if projected > limit {
            Status::Over
        } else if projected > 0
            && i128::from(projected) * 100 >= i128::from(limit) * i128::from(self.warn_percent)
        {
            Status::Near
        } else {
            Status::Ok
        };
        let over_date = over_date.map(|d| Date(d.0).text());
        let excess = (projected - limit).max(0);
        match status {
            Status::Exceeded => self.report.alerts.push(Alert {
                severity: Severity::Now,
                message: format!(
                    "{who}, {name}: already over the limit by {}. Ask the plan about returning the excess.",
                    dollars(to_date - limit)
                ),
            }),
            Status::Over => self.report.alerts.push(Alert {
                severity: Severity::Now,
                message: format!(
                    "{who}, {name}: projected to pass {} on {}, ending {} over. Lower the election before then.",
                    dollars(limit),
                    over_date.as_deref().unwrap_or("-"),
                    dollars(excess)
                ),
            }),
            Status::Near => self.report.alerts.push(Alert {
                severity: Severity::Watch,
                message: format!("{who}, {name}: projected at {} of {}.", dollars(projected), dollars(limit)),
            }),
            _ => {}
        }
        self.report.limits.push(LimitRow {
            who: who.into(),
            name: name.into(),
            to_date,
            projected,
            limit: Some(limit),
            status,
            over_date,
            excess,
            note: note.into(),
        });
    }

    /// A row that cannot be checked, with the reason.
    fn open(
        &mut self,
        who: &str,
        name: &str,
        status: Status,
        dated: &[(i64, i64, bool)],
        note: &str,
    ) {
        self.report.alerts.push(Alert {
            severity: Severity::Data,
            message: format!("{who}: {name}: {note}"),
        });
        self.report.limits.push(LimitRow {
            who: who.into(),
            name: name.into(),
            to_date: dated.iter().filter(|d| d.2).map(|d| d.1).sum(),
            projected: dated.iter().map(|d| d.1).sum(),
            limit: None,
            status,
            over_date: None,
            excess: 0,
            note: note.into(),
        });
    }
}

fn dated<'a>(
    years: impl IntoIterator<Item = &'a JobYear<'a>>,
    f: impl Fn(&Line) -> i64,
) -> Vec<(i64, i64, bool)> {
    years
        .into_iter()
        .flat_map(|y| y.lines.iter())
        .map(|l| (l.date, f(l), l.actual))
        .filter(|d| d.1 != 0)
        .collect()
}

/// Social Security tax withheld above the one-person maximum across employers.
pub fn excess_social_security(wages_by_employer: &[i64], pack: &RulePack) -> i64 {
    let tax = |wages: i64| {
        percent_of(
            wages.min(pack.social_security_wage_base),
            pack.social_security_rate_bp,
        )
    };
    let withheld: i64 = wages_by_employer.iter().map(|w| tax(*w)).sum();
    (withheld - tax(wages_by_employer.iter().sum())).max(0)
}

/// Additional Medicare: (owed on the return, withheld by employers).
pub fn additional_medicare(
    wages_by_employer: &[i64],
    filing: Filing,
    pack: &RulePack,
) -> Option<(i64, i64)> {
    let threshold = match filing {
        Filing::Unset => return None,
        Filing::Joint => pack.additional_medicare_joint,
        Filing::Separate => pack.additional_medicare_separate,
        Filing::Single | Filing::Head => pack.additional_medicare_other,
    };
    let rate = pack.additional_medicare_rate_bp;
    let owed = percent_of(
        (wages_by_employer.iter().sum::<i64>() - threshold).max(0),
        rate,
    );
    let withheld = wages_by_employer
        .iter()
        .map(|w| percent_of((w - pack.additional_medicare_withholding).max(0), rate))
        .sum();
    Some((owed, withheld))
}

pub(crate) fn age(person: &Person, pack: &RulePack) -> i64 {
    pack.year - person.birth_year
}

pub fn report(data: &Household, year: i64, today: Date) -> Report {
    let mut out = Report {
        year,
        supported_years: supported_years(),
        ..Report::default()
    };
    let Some(pack) = pack_for(year) else {
        out.alerts.push(Alert {
            severity: Severity::Data,
            message: format!(
                "There are no verified {year} rules in this version, so no limits are shown."
            ),
        });
        return out;
    };
    out.supported = true;
    out.rule_version = pack.version.clone();
    out.verified_on = pack.verified_on.clone();
    out.sources = pack.sources.clone();
    out.not_covered = pack.not_covered.clone();
    out.assumptions = vec![
        "Paychecks not yet entered are projected from each job's current election and gross pay.".into(),
        "Entered raises and election changes apply from their date; holiday shifts and bonuses not yet entered are not modelled.".into(),
        "Catch-up eligibility uses age at 31 December.".into(),
        "Employer contributions are compared with the plan limit as if fully vested.".into(),
    ];
    let filing = data.preferences.filing;

    let years: Vec<JobYear<'_>> = data
        .jobs
        .iter()
        .filter_map(|job| {
            let person = data.people.iter().find(|p| p.id == job.person_id)?;
            let cap = pack
                .deferral_limit(age(person, &pack))
                .min(job.plan_deferral_cap.unwrap_or(i64::MAX));
            job_year(job, &data.paychecks, &pack, today, cap)
        })
        .collect();

    let warn_percent = data.preferences.warn_percent;
    let mut check = Check {
        warn_percent,
        report: &mut out,
    };

    for person in &data.people {
        let mine: Vec<&JobYear<'_>> = years
            .iter()
            .filter(|y| y.job.person_id == person.id)
            .collect();
        let who = person.name.as_str();
        let limit = pack.deferral_limit(age(person, &pack));
        let checked: Vec<&JobYear<'_>> = mine
            .iter()
            .copied()
            .filter(|y| matches!(y.job.plan, Plan::K401 | Plan::B403))
            .collect();

        for y in mine.iter().filter(|y| y.job.plan == Plan::Other) {
            check.open(
                who,
                &format!("{} plan", y.job.employer),
                Status::Unsupported,
                &dated([*y], Line::deferral),
                "This plan type (such as 457(b) or SIMPLE) is not checked by this version.",
            );
        }

        if !checked.is_empty() {
            let deferrals = dated(checked.iter().copied(), Line::deferral);
            let deferred: i64 = deferrals.iter().map(|d| d.1).sum();
            let note = if limit > pack.elective_deferral {
                "Includes catch-up. One limit across all employers."
            } else {
                "One limit across all employers."
            };
            check.add(
                who,
                "401(k)/403(b) employee deferrals",
                limit,
                deferrals,
                note,
            );

            // Plan limit on all additions, per group of related employers.
            let catch_up = (deferred.min(limit) - pack.elective_deferral).max(0);
            let additions = |l: &Line| l.deferral() + l.after_tax + l.matched + l.employer_other;
            let mut groups: Vec<(String, Vec<&JobYear<'_>>)> = Vec::new();
            let unknown =
                checked.len() > 1 && checked.iter().any(|y| y.job.relation == Relation::Unknown);
            if unknown {
                groups.push((
                    "All employers (relationship not confirmed)".into(),
                    checked.clone(),
                ));
            } else {
                let related: Vec<_> = checked
                    .iter()
                    .copied()
                    .filter(|y| y.job.relation == Relation::Related)
                    .collect();
                if !related.is_empty() {
                    groups.push(("Related employers together".into(), related));
                }
                for y in checked
                    .iter()
                    .filter(|y| y.job.relation != Relation::Related)
                {
                    groups.push((y.job.employer.clone(), vec![*y]));
                }
            }
            for (label, group) in groups {
                let mut items = dated(group.iter().copied(), additions);
                // Catch-up deferrals do not count toward this limit.
                let deferred_here: i64 = group.iter().map(|y| y.total(Line::deferral)).sum();
                let excluded = catch_up.min(deferred_here);
                if excluded > 0 {
                    let last = items.iter().map(|i| i.0).max().unwrap_or(0);
                    items.push((last, -excluded, false));
                }
                let pay: i64 = group.iter().map(|y| y.total(|l| l.gross)).sum();
                let name = format!("Total plan additions: {label}");
                check.add(
                    who,
                    &name,
                    pack.annual_additions.min(pay),
                    items,
                    "Employee (without catch-up), employer and after-tax contributions.",
                );
            }

            for y in &checked {
                if let Some(cap) = y.job.plan_deferral_cap {
                    check.add(
                        who,
                        &format!("{} plan's own deferral cap", y.job.employer),
                        cap,
                        dated([*y], Line::deferral),
                        "Limit entered from the plan.",
                    );
                }
                let high_earner = y
                    .job
                    .prior_year_wages
                    .is_some_and(|w| w > pack.roth_catch_up_wage_threshold);
                if age(person, &pack) >= 50
                    && deferred > pack.elective_deferral
                    && high_earner
                    && y.total(|l| l.traditional) > 0
                {
                    check.report.alerts.push(Alert {
                        severity: Severity::Watch,
                        message: format!(
                            "{who}: prior-year wages at {} are over {}, so catch-up contributions there must be Roth.",
                            y.job.employer,
                            dollars(pack.roth_catch_up_wage_threshold)
                        ),
                    });
                }
            }
        }

        for y in &mine {
            let fsa = dated([*y], |l| l.health_fsa);
            if fsa.is_empty() {
                continue;
            }
            let name = format!("{} health FSA", y.job.employer);
            let (cap, note) = match y.job.health_fsa_limit {
                Some(cap) => (cap.min(pack.health_fsa), "Limit entered from the plan."),
                None => (
                    pack.health_fsa,
                    "IRS maximum for 2027; your plan's own limit may be lower.",
                ),
            };
            check.add(who, &name, cap, fsa, note);
        }

        let wages: Vec<i64> = mine.iter().map(|y| y.total(|l| l.fica_wages)).collect();
        let excess = excess_social_security(&wages, &pack);
        if excess > 0 {
            check.report.alerts.push(Alert {
                severity: Severity::Opportunity,
                message: format!(
                    "{who}: about {} of extra Social Security tax is expected to be withheld across employers, and is claimed back on the tax return (estimate).",
                    dollars(excess)
                ),
            });
        }
    }

    // HSA: family coverage is one limit shared by the household.
    let hsa = |l: &Line| l.hsa + l.employer_hsa;
    let family: Vec<&Person> = data
        .people
        .iter()
        .filter(|p| p.hsa_coverage == Coverage::Family)
        .collect();
    let catch_up = |p: &Person, months: u32| {
        if age(p, &pack) >= 55 {
            pack.hsa_catch_up_55 * i64::from(months) / 12
        } else {
            0
        }
    };
    if !family.is_empty() {
        let items = dated(years.iter(), hsa);
        match family
            .iter()
            .map(|p| p.hsa_months)
            .collect::<Option<Vec<_>>>()
        {
            Some(months) => {
                let shared =
                    pack.hsa_family * i64::from(months.iter().copied().max().unwrap_or(0)) / 12;
                let extra: i64 = data
                    .people
                    .iter()
                    .filter(|p| p.hsa_coverage != Coverage::None)
                    .map(|p| catch_up(p, p.hsa_months.unwrap_or(0)))
                    .sum();
                check.add("Household", "HSA (family coverage)", shared + extra, items,
                    "Includes employer money. Each person's age-55 amount goes into that person's own account.");
            }
            None => check.open(
                "Household",
                "HSA (family coverage)",
                Status::Incomplete,
                &items,
                "Enter the number of months of HSA eligibility.",
            ),
        }
    } else {
        for person in &data.people {
            let items = dated(years.iter().filter(|y| y.job.person_id == person.id), hsa);
            if items.is_empty() {
                continue;
            }
            match (person.hsa_coverage, person.hsa_months) {
                (Coverage::SelfOnly, Some(months)) => check.add(
                    &person.name,
                    "HSA (self-only)",
                    pack.hsa_self * i64::from(months) / 12 + catch_up(person, months),
                    items,
                    "Includes employer money.",
                ),
                _ => check.open(
                    &person.name,
                    "HSA",
                    Status::Incomplete,
                    &items,
                    "Enter the HSA coverage and months of eligibility on the person.",
                ),
            }
        }
    }

    let care = dated(years.iter(), |l| l.dependent_care);
    if !care.is_empty() {
        match filing {
            Filing::Unset => check.open(
                "Household",
                "Dependent care FSA",
                Status::Incomplete,
                &care,
                "Choose the filing status.",
            ),
            Filing::Separate => check.add(
                "Household",
                "Dependent care FSA",
                pack.dependent_care_separate,
                care,
                "Married filing separately.",
            ),
            _ => check.add(
                "Household",
                "Dependent care FSA",
                pack.dependent_care,
                care,
                "One limit per household.",
            ),
        }
    }

    let all_wages: Vec<i64> = years.iter().map(|y| y.total(|l| l.fica_wages)).collect();
    match additional_medicare(&all_wages, filing, &pack) {
        Some((owed, withheld)) if owed > withheld => out.alerts.push(Alert {
            severity: Severity::Watch,
            message: format!(
                "Additional Medicare tax of about {} is expected to be owed beyond what employers withhold (estimate).",
                dollars(owed - withheld)
            ),
        }),
        None if all_wages.iter().sum::<i64>() > pack.additional_medicare_separate => out.alerts.push(Alert {
            severity: Severity::Data,
            message: "Choose the filing status to check Additional Medicare tax.".into(),
        }),
        _ => {}
    }

    out.matches = matches(data, &years, &pack, today);
    for row in &out.matches {
        if row.missed > 0 {
            let advice = row.suggested_percent_bp.map_or(String::new(), |bp| {
                format!(
                    " Setting {}% for the remaining paychecks would help.",
                    f64::from(bp) / 100.0
                )
            });
            out.alerts.push(Alert {
                severity: Severity::Opportunity,
                message: format!(
                    "{}: {} of {} match is on course to be missed.{advice}",
                    row.person,
                    dollars(row.missed),
                    row.employer
                ),
            });
        }
        if row.possible_true_up > 0 {
            out.alerts.push(Alert {
                severity: Severity::Data,
                message: format!(
                    "{}: it is not known whether {} pays a true-up; {} depends on it.",
                    row.person,
                    row.employer,
                    dollars(row.possible_true_up)
                ),
            });
        }
    }
    for y in &years {
        let employer = &y.job.employer;
        if y.missing > 0 {
            out.alerts.push(Alert {
                severity: Severity::Data,
                message: format!("{employer}: {} past pay date(s) have no paycheck entered; they are assumed as elected.", y.missing),
            });
        }
        if y.unreconciled > 0 {
            out.alerts.push(Alert {
                severity: Severity::Data,
                message: format!("{employer}: {} paycheck(s) where net pay does not equal gross less deductions.", y.unreconciled),
            });
        }
    }
    out.alerts.sort_by_key(|a| a.severity);
    out
}

/// Match per job, and elections for the remaining paychecks that collect the
/// most match without passing the person's limit: match-earning deferrals
/// first (highest rate first), then the rest of the room spread over pay.
fn matches(data: &Household, years: &[JobYear<'_>], pack: &RulePack, today: Date) -> Vec<MatchRow> {
    let mut rows = Vec::new();
    for person in &data.people {
        let mine: Vec<&JobYear<'_>> = years
            .iter()
            .filter(|y| {
                y.job.person_id == person.id && matches!(y.job.plan, Plan::K401 | Plan::B403)
            })
            .collect();
        // Only paychecks still ahead can be changed.
        let ahead: Vec<(usize, i64)> = mine
            .iter()
            .map(|y| {
                let future: Vec<&Line> = y
                    .lines
                    .iter()
                    .filter(|l| !l.actual && l.date >= today.0)
                    .collect();
                (future.len(), future.iter().map(|l| l.gross).sum())
            })
            .collect();
        let limit = pack.deferral_limit(pack.year - person.birth_year);
        let fixed: i64 = mine
            .iter()
            .map(|y| {
                y.total(|l| {
                    if l.actual || l.date < today.0 {
                        l.deferral()
                    } else {
                        0
                    }
                })
            })
            .sum();
        let mut room = (limit - fixed).max(0);

        let cap_left: Vec<i64> = mine
            .iter()
            .map(|y| {
                let used = y.total(|l| {
                    if l.actual || l.date < today.0 {
                        l.deferral()
                    } else {
                        0
                    }
                });
                y.job
                    .plan_deferral_cap
                    .map_or(i64::MAX, |c| (c - used).max(0))
            })
            .collect();
        let mut plan = vec![0i64; mine.len()];
        let mut slices: Vec<(u32, usize, i64)> = Vec::new();
        for (i, y) in mine.iter().enumerate() {
            let mut lower = 0;
            for tier in &y.job.match_tiers {
                let upper = percent_of(ahead[i].1, tier.up_to_bp);
                slices.push((tier.rate_bp, i, upper - lower));
                lower = upper;
            }
        }
        slices.sort_by_key(|s| std::cmp::Reverse(s.0));
        for (_, i, width) in slices {
            let take = width.min(room).min(cap_left[i] - plan[i]).max(0);
            plan[i] += take;
            room -= take;
        }
        let spare: Vec<i64> = (0..mine.len())
            .map(|i| (ahead[i].1 - plan[i]).min(cap_left[i] - plan[i]).max(0))
            .collect();
        let total_spare: i64 = spare.iter().sum();
        if total_spare > 0 {
            let extra = room.min(total_spare);
            for i in 0..mine.len() {
                plan[i] +=
                    (i128::from(extra) * i128::from(spare[i]) / i128::from(total_spare)) as i64;
            }
        }

        for (i, y) in mine.iter().enumerate() {
            if y.job.match_tiers.is_empty() {
                continue;
            }
            let pay = y.total(|l| l.gross).min(pack.compensation_limit);
            let per_pay = y.total(|l| l.matched);
            let annual = match_for(y.job, pay, y.total(Line::deferral));
            let available = match_for(y.job, pay, pay);
            let top_up = (annual - per_pay).max(0);
            let expected = per_pay + if y.job.true_up == Tri::Yes { top_up } else { 0 };
            let (remaining, future_pay) = ahead[i];
            rows.push(MatchRow {
                person: person.name.clone(),
                employer: y.job.employer.clone(),
                available,
                expected,
                missed: (available - expected).max(0),
                possible_true_up: if y.job.true_up == Tri::Unknown {
                    top_up
                } else {
                    0
                },
                current_percent_bp: y.job.traditional_bp + y.job.roth_bp,
                suggested_percent_bp: (future_pay > 0)
                    .then(|| (i128::from(plan[i]) * 10_000 / i128::from(future_pay)) as u32),
                remaining_paychecks: remaining,
                vested_bp: crate::projection::vested_bp(y.job, pack.year),
            });
        }
    }
    rows
}
