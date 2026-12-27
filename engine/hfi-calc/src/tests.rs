//! Expected values come from the golden examples of Assignment 00 (computed by
//! a separate script) or are worked by hand in the comments. Synthetic data.

use crate::limits::{additional_medicare, excess_social_security, Status};
use crate::rules::pack_for;
use crate::schedule::{match_for, pay_dates};
use crate::*;

fn day(text: &str) -> Date {
    Date::parse(text).expect("test date")
}

fn person(id: &str, birth_year: i64) -> Person {
    Person {
        id: id.into(),
        name: id.into(),
        birth_year,
        ..Person::default()
    }
}

/// Biweekly from 8 January 2027: 26 pay dates.
fn job(id: &str, who: &str, gross: i64, deferral_bp: u32) -> Job {
    Job {
        id: id.into(),
        person_id: who.into(),
        employer: id.into(),
        first_pay_date: "2027-01-08".into(),
        gross_per_pay: gross,
        plan: Plan::K401,
        traditional_bp: deferral_bp,
        relation: Relation::Unrelated,
        ..Job::default()
    }
}

fn household(people: Vec<Person>, jobs: Vec<Job>) -> Household {
    Household {
        people,
        jobs,
        ..Household::default()
    }
}

fn row<'a>(report: &'a Report, name: &str) -> &'a limits::LimitRow {
    report
        .limits
        .iter()
        .find(|r| r.name.contains(name))
        .unwrap_or_else(|| panic!("no row {name}: {:?}", report.limits))
}

#[test]
fn dates_round_trip_and_reject_nonsense() {
    for text in ["2027-01-01", "2028-02-29", "2027-12-31", "2000-02-29"] {
        assert_eq!(day(text).text(), text);
    }
    assert_eq!(day("2027-01-08").0 + 14 * 24, day("2027-12-10").0);
    for bad in [
        "2027-02-29",
        "2027-13-01",
        "2027-1-01",
        "27-01-01",
        "2027-01-01x",
        "+027-01-01",
    ] {
        assert!(Date::parse(bad).is_none(), "{bad}");
    }
}

#[test]
fn pay_schedules() {
    let year = (day("2027-01-01"), day("2027-12-31"));
    assert_eq!(pay_dates(&job("a", "p", 1, 0), year.0, year.1).len(), 26);
    let mut weekly = job("w", "p", 1, 0);
    weekly.frequency = Frequency::Weekly;
    weekly.first_pay_date = "2027-01-01".into();
    assert_eq!(pay_dates(&weekly, year.0, year.1).len(), 53);
    let mut semi = job("s", "p", 1, 0);
    semi.frequency = Frequency::Semimonthly;
    semi.first_pay_date = "2027-01-15".into();
    let dates = pay_dates(&semi, year.0, year.1);
    assert_eq!(dates.len(), 24);
    assert_eq!(dates[3].text(), "2027-02-28");
    let mut monthly = job("m", "p", 1, 0);
    monthly.frequency = Frequency::Monthly;
    monthly.first_pay_date = "2027-01-31".into();
    monthly.end_date = Some("2027-04-30".into());
    let dates: Vec<String> = pay_dates(&monthly, year.0, year.1)
        .iter()
        .map(|d| d.text())
        .collect();
    assert_eq!(
        dates,
        ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]
    );
    // An anchor in an earlier year still lands on the same fortnight.
    let mut old = job("o", "p", 1, 0);
    old.first_pay_date = "2026-12-25".into();
    assert_eq!(pay_dates(&old, year.0, year.1)[0].text(), "2027-01-08");
}

#[test]
fn rounding_is_half_up_to_the_cent() {
    assert_eq!(percent_of(576_923, 800), 46_154);
    assert_eq!(percent_of(5, 1_000), 1);
    assert_eq!(percent_of(4, 1_000), 0);
    assert_eq!(dollars(-123_456_789), "-$1,234,567.89");
}

/// G01: 130,000 and 90,000 from two employers.
#[test]
fn g01_excess_social_security() {
    let pack = pack_for(2027).expect("pack");
    assert_eq!(
        excess_social_security(&[13_000_000, 9_000_000], &pack),
        171_740
    );
    assert_eq!(excess_social_security(&[13_000_000], &pack), 0);
    assert_eq!(excess_social_security(&[30_000_000], &pack), 0);
}

/// G02: 180,000 + 60,000 and a spouse's 70,000, filing jointly.
#[test]
fn g02_additional_medicare() {
    let pack = pack_for(2027).expect("pack");
    let wages = [18_000_000, 6_000_000, 7_000_000];
    assert_eq!(
        additional_medicare(&wages, Filing::Joint, &pack),
        Some((54_000, 0))
    );
    assert_eq!(additional_medicare(&wages, Filing::Unset, &pack), None);
}

/// G03: 8% of 150,000 and 15% of 100,000, biweekly from 8 January.
#[test]
fn g03_deferral_breach_across_two_employers() {
    let data = household(
        vec![person("A", 1990)],
        vec![
            job("one", "A", 576_923, 800),
            job("two", "A", 384_615, 1500),
        ],
    );
    let out = report(&data, 2027, day("2027-01-01"));
    let r = row(&out, "employee deferrals");
    assert_eq!(r.projected, 2_699_996);
    assert_eq!(r.limit, Some(2_550_000));
    assert_eq!(r.status, Status::Over);
    assert_eq!(r.over_date.as_deref(), Some("2027-12-10"));
    assert_eq!(r.excess, 149_996);
    assert!(out.alerts[0].message.contains("2027-12-10"));
}

/// G04: 30% of 5,000 biweekly, 50% match to 6%: front-loading loses match.
#[test]
fn g04_match_and_true_up() {
    let mut j = job("one", "A", 500_000, 3000);
    j.match_tiers = vec![MatchTier {
        rate_bp: 5_000,
        up_to_bp: 600,
    }];
    j.stops_at_limit = true;
    j.true_up = Tri::No;
    let data = |j: &Job| household(vec![person("A", 1990)], vec![j.clone()]);
    let today = day("2027-01-01");

    let out = report(&data(&j), 2027, today);
    assert_eq!(out.matches[0].expected, 255_000);
    assert_eq!(out.matches[0].available, 390_000);
    assert_eq!(out.matches[0].missed, 135_000);
    // 25,500 over 26 pays of 5,000 is 19.61%.
    assert_eq!(out.matches[0].suggested_percent_bp, Some(1961));

    j.true_up = Tri::Yes;
    assert_eq!(report(&data(&j), 2027, today).matches[0].expected, 390_000);
    j.true_up = Tri::Unknown;
    let unknown = report(&data(&j), 2027, today);
    assert_eq!(unknown.matches[0].expected, 255_000);
    assert_eq!(unknown.matches[0].possible_true_up, 135_000);
}

#[test]
fn tiered_match() {
    let mut j = job("one", "A", 0, 0);
    j.match_tiers = vec![
        MatchTier {
            rate_bp: 10_000,
            up_to_bp: 300,
        },
        MatchTier {
            rate_bp: 5_000,
            up_to_bp: 500,
        },
    ];
    // On 1,000.00 of pay: 30.00 in full plus half of the next 20.00.
    assert_eq!(match_for(&j, 100_000, 100_000), 4_000);
    assert_eq!(match_for(&j, 100_000, 4_000), 3_500);
    assert_eq!(match_for(&j, 100_000, 2_000), 2_000);
}

#[test]
fn suggestion_takes_the_richest_match_first_and_stays_under_the_limit() {
    let mut rich = job("rich", "A", 1_000_000, 0);
    rich.match_tiers = vec![MatchTier {
        rate_bp: 10_000,
        up_to_bp: 600,
    }];
    let mut poor = job("poor", "A", 1_000_000, 0);
    poor.match_tiers = vec![MatchTier {
        rate_bp: 2_500,
        up_to_bp: 600,
    }];
    let out = report(
        &household(vec![person("A", 1990)], vec![poor, rich]),
        2027,
        day("2027-01-01"),
    );
    let total: i64 = out
        .matches
        .iter()
        .map(|m| 26_000_000 * i64::from(m.suggested_percent_bp.unwrap_or(0)) / 10_000)
        .sum();
    assert!(total <= 2_550_000, "{total}");
    assert!(total > 2_540_000, "{total}");
    assert!(out
        .matches
        .iter()
        .all(|m| m.suggested_percent_bp.unwrap_or(0) >= 300));
}

#[test]
fn catch_up_ages() {
    let pack = pack_for(2027).expect("pack");
    for (age, limit) in [
        (49, 2_550_000),
        (50, 3_400_000),
        (59, 3_400_000),
        (60, 3_725_000),
        (63, 3_725_000),
        (64, 3_400_000),
    ] {
        assert_eq!(pack.deferral_limit(age), limit, "age {age}");
    }
}

#[test]
fn exactly_at_the_limit_is_not_over_and_one_cent_more_is() {
    let mut data = household(vec![person("A", 1990)], vec![job("one", "A", 0, 0)]);
    let check = |amount: i64| Paycheck {
        id: "s".into(),
        job_id: "one".into(),
        pay_date: "2027-12-31".into(),
        kind: PayKind::Summary,
        gross: 20_000_000,
        traditional: amount,
        ..Paycheck::default()
    };
    for (amount, status) in [(2_550_000, Status::Near), (2_550_001, Status::Exceeded)] {
        data.paychecks = vec![check(amount)];
        assert_eq!(
            row(
                &report(&data, 2027, day("2027-12-31")),
                "employee deferrals"
            )
            .status,
            status
        );
    }
}

#[test]
fn entered_paychecks_replace_projections_without_double_counting() {
    let mut data = household(
        vec![person("A", 1990)],
        vec![job("one", "A", 500_000, 1000)],
    );
    let check = |date: &str, kind: PayKind, amount: i64| Paycheck {
        id: date.into(),
        job_id: "one".into(),
        pay_date: date.into(),
        kind,
        gross: 500_000,
        traditional: amount,
        ..Paycheck::default()
    };
    let total = |data: &Household| {
        row(&report(data, 2027, day("2027-03-01")), "employee deferrals").projected
    };
    assert_eq!(total(&data), 26 * 50_000);
    // Paid a day early: still replaces that fortnight.
    data.paychecks = vec![check("2027-01-07", PayKind::Regular, 70_000)];
    assert_eq!(total(&data), 25 * 50_000 + 70_000);
    // A bonus is extra.
    data.paychecks
        .push(check("2027-02-01", PayKind::Bonus, 30_000));
    assert_eq!(total(&data), 25 * 50_000 + 100_000);
    // Totals to 2 April cover its seven pay dates.
    data.paychecks = vec![check("2027-04-02", PayKind::Summary, 400_000)];
    assert_eq!(total(&data), 400_000 + 19 * 50_000);
}

#[test]
fn plan_additions_by_employer_relationship() {
    let mut a = job("one", "A", 1_400_000, 0);
    let mut b = job("two", "A", 1_400_000, 0);
    a.nonelective_bp = 1500;
    b.nonelective_bp = 1500;
    let build = |a: &Job, b: &Job| household(vec![person("A", 1990)], vec![a.clone(), b.clone()]);
    let today = day("2027-01-01");
    // 54,600 each: under 75,000 separately, over it together.
    let separate = report(&build(&a, &b), 2027, today);
    assert!(separate
        .limits
        .iter()
        .filter(|r| r.name.starts_with("Total plan"))
        .all(|r| r.status == Status::Ok));
    a.relation = Relation::Related;
    b.relation = Relation::Related;
    assert_eq!(
        row(&report(&build(&a, &b), 2027, today), "Related employers").status,
        Status::Over
    );
    a.relation = Relation::Unknown;
    assert_eq!(
        row(&report(&build(&a, &b), 2027, today), "not confirmed").status,
        Status::Over
    );
}

#[test]
fn catch_up_does_not_count_toward_plan_additions() {
    // Age 55, 34,000 deferred; employer 10% of pay up to the 375,000
    // compensation limit: 25,500 + 37,500 = 63,000 counts.
    let mut j = job("one", "A", 1_700_000, 0);
    j.traditional_bp = 1000;
    j.stops_at_limit = true;
    j.nonelective_bp = 1000;
    let out = report(
        &household(vec![person("A", 1972)], vec![j]),
        2027,
        day("2027-01-01"),
    );
    let r = row(&out, "Total plan");
    assert_eq!(r.projected, 3_400_000 + 3_750_000 - 850_000);
    assert_eq!(r.status, Status::Ok);
}

#[test]
fn shared_and_incomplete_health_accounts() {
    let mut a = person("A", 1990);
    let mut b = person("B", 1990);
    a.hsa_coverage = Coverage::Family;
    a.hsa_months = Some(12);
    b.hsa_coverage = Coverage::Family;
    b.hsa_months = Some(12);
    let mut ja = job("one", "A", 500_000, 0);
    let mut jb = job("two", "B", 500_000, 0);
    ja.hsa_per_pay = 20_000;
    jb.hsa_per_pay = 20_000;
    ja.health_fsa_per_pay = 10_000;
    jb.dependent_care_per_pay = 30_000;
    let mut data = household(vec![a, b], vec![ja, jb]);
    let out = report(&data, 2027, day("2027-01-01"));
    // 2 x 26 x 200 = 10,400 against one family limit of 9,000.
    assert_eq!(row(&out, "family coverage").excess, 140_000);
    // The IRS maximum applies when the plan's own limit is not entered.
    assert_eq!(row(&out, "health FSA").limit, Some(350_000));
    assert_eq!(row(&out, "Dependent care").status, Status::Incomplete);
    data.preferences.filing = Filing::Joint;
    data.people[0].hsa_months = None;
    let out = report(&data, 2027, day("2027-01-01"));
    assert_eq!(row(&out, "Dependent care").limit, Some(750_000));
    assert_eq!(row(&out, "family coverage").status, Status::Incomplete);
}

#[test]
fn unsupported_year_and_plan_show_no_limit() {
    let mut j = job("one", "A", 500_000, 1000);
    let data = household(vec![person("A", 1990)], vec![j.clone()]);
    let out = report(&data, 2028, day("2028-01-01"));
    assert!(!out.supported && out.limits.is_empty() && out.matches.is_empty());
    j.plan = Plan::Other;
    let out = report(
        &household(vec![person("A", 1990)], vec![j]),
        2027,
        day("2027-01-01"),
    );
    assert_eq!(out.limits[0].status, Status::Unsupported);
    assert_eq!(out.limits[0].limit, None);
}

/// G05: owed 6,000 after withholding, 1,000 paid, 2,000 reserved, 6 paychecks.
#[test]
fn g05_tax_reserve() {
    let mut data = household(vec![person("A", 1990)], vec![job("one", "A", 500_000, 0)]);
    data.tax_items = vec![TaxItem {
        id: "t".into(),
        label: "Balance due".into(),
        due_date: "2027-04-02".into(),
        amount: 600_000,
        paid: 100_000,
    }];
    data.preferences.tax_reserve = 200_000;
    // 8 Jan to 19 Mar: six pay dates before the deadline (2 April is not before it).
    let out = tax_report(&data, day("2027-01-01"));
    assert_eq!(out.rows[0].paychecks_before, 6);
    assert_eq!(out.rows[0].gap, 300_000);
    assert_eq!(out.required_per_paycheck, 50_000);
    assert_eq!(out.rows[0].projected_shortfall, 300_000);
    data.preferences.planned_per_paycheck = 40_000;
    assert_eq!(
        tax_report(&data, day("2027-01-01")).rows[0].projected_shortfall,
        60_000
    );
    // No paycheck left before the deadline.
    let late = tax_report(&data, day("2027-03-27"));
    assert_eq!(
        (late.due_before_next_paycheck, late.required_per_paycheck),
        (300_000, 0)
    );
    assert!(tax_report(&data, day("2027-05-01")).rows[0].overdue);
}

#[test]
fn reserve_covers_deadlines_in_order() {
    let mut data = household(vec![person("A", 1990)], vec![job("one", "A", 500_000, 0)]);
    let item = |id: &str, due: &str, amount| TaxItem {
        id: id.into(),
        label: id.into(),
        due_date: due.into(),
        amount,
        paid: 0,
    };
    // Listed out of order. 6 pays before April, 12 before the end of June.
    data.tax_items = vec![
        item("later", "2027-06-25", 900_000),
        item("first", "2027-04-02", 300_000),
    ];
    data.preferences.tax_reserve = 100_000;
    let out = tax_report(&data, day("2027-01-01"));
    assert_eq!(out.rows[0].label, "first");
    assert_eq!((out.rows[0].gap, out.rows[1].gap), (200_000, 900_000));
    // 2,000 over 6 = 333.34; 11,000 over 12 = 916.67, which is the binding one.
    assert_eq!(out.required_per_paycheck, 91_667);
}

#[test]
fn invalid_records_are_rejected() {
    assert!(person("", 1990).validate().is_err());
    assert!(person("A", 90).validate().is_err());
    let mut j = job("one", "A", -1, 0);
    assert!(j.validate().is_err());
    j.gross_per_pay = 1;
    j.traditional_bp = 9000;
    j.roth_bp = 2000;
    assert!(j.validate().is_err());
    j.roth_bp = 0;
    j.match_tiers = vec![
        MatchTier {
            rate_bp: 100,
            up_to_bp: 600,
        },
        MatchTier {
            rate_bp: 100,
            up_to_bp: 600,
        },
    ];
    assert!(j.validate().is_err());
    assert!(Paycheck {
        pay_date: "2027-02-30".into(),
        ..Paycheck::default()
    }
    .validate()
    .is_err());
    let paid = Paycheck {
        gross: 100,
        federal_tax: 10,
        net: Some(95),
        ..Paycheck::default()
    };
    assert_eq!(paid.net_difference(), Some(5));
}
