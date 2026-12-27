//! Pay dates, and each job's year as entered paychecks plus projected ones.

use crate::date::{days_in, Date};
use crate::model::{Frequency, Job, PayKind, Paycheck, Plan};
use crate::percent_of;
use crate::rules::RulePack;

/// Scheduled pay dates in `from..=to`. Holiday shifts are not modelled.
pub fn pay_dates(job: &Job, from: Date, to: Date) -> Vec<Date> {
    let Some(first) = Date::parse(&job.first_pay_date) else {
        return Vec::new();
    };
    let to = job
        .end_date
        .as_deref()
        .and_then(Date::parse)
        .map_or(to, |end| end.min(to));
    let from = from.max(first);
    let mut out = Vec::new();
    match job.frequency {
        Frequency::Weekly | Frequency::Biweekly => {
            let step = if job.frequency == Frequency::Weekly {
                7
            } else {
                14
            };
            let mut day = first.0 + (from.0 - first.0 + step - 1).div_euclid(step) * step;
            while day <= to.0 {
                out.push(Date(day));
                day += step;
            }
        }
        Frequency::Semimonthly | Frequency::Monthly => {
            let (_, _, anchor) = first.parts();
            let mut days = vec![anchor];
            if job.frequency == Frequency::Semimonthly {
                days.push(job.second_day.unwrap_or(31));
            }
            let (mut year, mut month, _) = from.parts();
            while Date::new(year, month, 1).is_some_and(|d| d <= to) {
                let mut this_month: Vec<Date> = days
                    .iter()
                    .filter_map(|d| Date::new(year, month, (*d).min(days_in(year, month))))
                    .filter(|d| *d >= from && *d <= to)
                    .collect();
                this_month.sort();
                this_month.dedup();
                out.extend(this_month);
                month += 1;
                if month > 12 {
                    (year, month) = (year + 1, 1);
                }
            }
        }
    }
    out
}

/// Match for one amount of pay and the deferral taken from it.
pub fn match_for(job: &Job, pay: i64, deferral: i64) -> i64 {
    let mut lower = 0;
    let mut total = 0;
    for tier in &job.match_tiers {
        let upper = percent_of(pay, tier.up_to_bp);
        let slice = deferral.min(upper) - lower;
        if slice > 0 {
            total += percent_of(slice, tier.rate_bp);
        }
        lower = upper;
    }
    total
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Line {
    pub date: i64,
    pub actual: bool,
    pub gross: i64,
    pub traditional: i64,
    pub roth: i64,
    pub after_tax: i64,
    pub matched: i64,
    pub employer_other: i64,
    pub hsa: i64,
    pub employer_hsa: i64,
    pub health_fsa: i64,
    pub dependent_care: i64,
    pub fica_wages: i64,
}

impl Line {
    pub fn deferral(&self) -> i64 {
        self.traditional + self.roth
    }
}

pub struct JobYear<'a> {
    pub job: &'a Job,
    /// Entered and projected pay, in date order.
    pub lines: Vec<Line>,
    pub projected: usize,
    /// Projected pay dates that are already past.
    pub missing: usize,
    pub unreconciled: usize,
}

impl JobYear<'_> {
    pub fn total(&self, f: impl Fn(&Line) -> i64) -> i64 {
        self.lines.iter().map(f).sum()
    }
    pub fn actual(&self, f: impl Fn(&Line) -> i64) -> i64 {
        self.lines.iter().filter(|l| l.actual).map(f).sum()
    }
}

/// `deferral_cap` limits this job's own deferrals when its payroll stops them.
pub fn job_year<'a>(
    job: &'a Job,
    checks: &[Paycheck],
    pack: &RulePack,
    today: Date,
    deferral_cap: i64,
) -> Option<JobYear<'a>> {
    let start = Date::new(pack.year, 1, 1)?;
    let end = Date::new(pack.year, 12, 31)?;
    let mut mine: Vec<(Date, &Paycheck)> = checks
        .iter()
        .filter(|c| c.job_id == job.id)
        .filter_map(|c| Date::parse(&c.pay_date).map(|d| (d, c)))
        .filter(|(d, _)| *d >= start && *d <= end)
        .collect();
    mine.sort_by_key(|(d, _)| *d);

    let mut lines: Vec<Line> = mine
        .iter()
        .map(|(d, c)| Line {
            date: d.0,
            actual: true,
            gross: c.gross,
            traditional: c.traditional,
            roth: c.roth,
            after_tax: c.after_tax,
            matched: c.employer_match,
            employer_other: c.employer_other,
            hsa: c.hsa,
            employer_hsa: c.employer_hsa,
            health_fsa: c.health_fsa,
            dependent_care: c.dependent_care,
            fica_wages: (c.gross - c.hsa - c.health_fsa - c.dependent_care - c.other_pretax).max(0),
        })
        .collect();

    // Each regular paycheck accounts for the nearest scheduled date.
    let scheduled = pay_dates(job, start, end);
    let summary = mine
        .iter()
        .filter(|(_, c)| c.kind == PayKind::Summary)
        .map(|(d, _)| *d)
        .max();
    let window = match job.frequency {
        Frequency::Weekly => 3,
        Frequency::Biweekly => 6,
        Frequency::Semimonthly => 7,
        Frequency::Monthly => 14,
    };
    let mut taken = vec![false; scheduled.len()];
    for (date, _) in mine.iter().filter(|(_, c)| c.kind == PayKind::Regular) {
        let nearest = (0..scheduled.len())
            .filter(|i| !taken[*i] && (scheduled[*i].0 - date.0).abs() <= window)
            .min_by_key(|i| (scheduled[*i].0 - date.0).abs());
        if let Some(i) = nearest {
            taken[i] = true;
        }
    }

    let mut deferred: i64 = lines.iter().map(Line::deferral).sum();
    let mut compensation: i64 = lines.iter().map(|l| l.gross).sum();
    let (mut projected, mut missing) = (0, 0);
    for (i, date) in scheduled.iter().enumerate() {
        if taken[i] || summary.is_some_and(|s| *date <= s) {
            continue;
        }
        // The latest raise or election in force on this pay date.
        let change = job
            .changes
            .iter()
            .filter_map(|c| Date::parse(&c.from).map(|d| (d, c)))
            .filter(|(from, _)| from <= date)
            .max_by_key(|(from, _)| *from)
            .map(|(_, c)| c);
        let gross = change.map_or(job.gross_per_pay, |c| c.gross_per_pay);
        let (traditional_bp, roth_bp) = change.map_or((job.traditional_bp, job.roth_bp), |c| {
            (c.traditional_bp, c.roth_bp)
        });
        let has_plan = job.plan != Plan::None;
        let (mut traditional, mut roth, mut after_tax) = if has_plan {
            (
                percent_of(gross, traditional_bp),
                percent_of(gross, roth_bp),
                percent_of(gross, job.after_tax_bp),
            )
        } else {
            (0, 0, 0)
        };
        if job.stops_at_limit {
            let room = (deferral_cap - deferred).max(0);
            traditional = traditional.min(room);
            roth = roth.min(room - traditional);
        }
        // Plan formulas ignore pay above the compensation limit.
        let counted = gross.min((pack.compensation_limit - compensation).max(0));
        compensation += gross;
        deferred += traditional + roth;
        if !has_plan {
            after_tax = 0;
        }
        lines.push(Line {
            date: date.0,
            actual: false,
            gross,
            traditional,
            roth,
            after_tax,
            matched: if has_plan {
                match_for(job, counted, traditional + roth)
            } else {
                0
            },
            employer_other: if has_plan {
                percent_of(counted, job.nonelective_bp)
            } else {
                0
            },
            hsa: job.hsa_per_pay,
            employer_hsa: job.employer_hsa_per_pay,
            health_fsa: job.health_fsa_per_pay,
            dependent_care: job.dependent_care_per_pay,
            fica_wages: (gross
                - job.hsa_per_pay
                - job.health_fsa_per_pay
                - job.dependent_care_per_pay)
                .max(0),
        });
        projected += 1;
        if *date < today {
            missing += 1;
        }
    }
    lines.sort_by_key(|l| l.date);
    let unreconciled = mine
        .iter()
        .filter(|(_, c)| c.net_difference().is_some_and(|d| d != 0))
        .count();
    Some(JobYear {
        job,
        lines,
        projected,
        missing,
        unreconciled,
    })
}
