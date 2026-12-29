//! Tax forecast checks. Expected figures are worked by hand from the printed
//! tables or come from the Assignment 00 golden examples. Synthetic data.

use super::*;
use crate::{Person, TaxProfile};

fn pack() -> RulePack {
    pack_for(2027).expect("pack")
}

fn day(text: &str) -> Date {
    Date::parse(text).expect("date")
}

/// Rev. Proc. 2026-35 prints the tax at the foot of each bracket.
#[test]
fn bracket_tables_reproduce_the_printed_amounts() {
    let p = pack();
    for (filing, taxable, printed) in [
        (Filing::Joint, 2_560_000, 256_000),
        (Filing::Joint, 10_405_000, 1_197_400),
        (Filing::Joint, 21_825_000, 3_709_800),
        (Filing::Joint, 41_665_000, 8_471_400),
        (Filing::Joint, 52_910_000, 12_069_800),
        (Filing::Joint, 79_365_000, 21_329_050),
        (Filing::Head, 1_825_000, 182_500),
        (Filing::Head, 6_965_000, 799_300),
        (Filing::Head, 10_910_000, 1_667_200),
        (Filing::Head, 20_830_000, 4_048_000),
        (Filing::Head, 26_455_000, 5_848_000),
        (Filing::Head, 66_135_000, 19_736_000),
        (Filing::Single, 1_280_000, 128_000),
        (Filing::Single, 5_202_500, 598_700),
        (Filing::Single, 10_912_500, 1_854_900),
        (Filing::Single, 20_832_500, 4_235_700),
        (Filing::Single, 26_455_000, 6_034_900),
        (Filing::Single, 66_137_500, 19_923_775),
        (Filing::Separate, 39_682_500, 10_664_525),
    ] {
        assert_eq!(
            income_tax(taxable, 0, filing, &p),
            Some(printed),
            "{filing:?} {taxable}"
        );
    }
}

/// Single, 40,000 ordinary and 20,000 gains: 11,050 of gains at 0%, rest at 15%.
#[test]
fn gains_fill_the_zero_band_first() {
    let p = pack();
    // 1,280 + 12% of 27,200 = 4,544; plus 15% of 8,950 = 1,342.50.
    assert_eq!(
        income_tax(6_000_000, 2_000_000, Filing::Single, &p),
        Some(588_650)
    );
}

#[test]
fn golden_g07_safe_harbor() {
    let p = pack();
    let out = safe_harbor(
        4_000_000,
        2_900_000,
        0,
        Some(2_800_000),
        Some(20_000_000),
        Filing::Joint,
        &p,
    );
    assert_eq!(
        (out.required, out.shortfall),
        (Some(3_080_000), Some(180_000))
    );
    assert_eq!(out.installments.len(), 4);
    assert_eq!(out.installments[0].amount, 45_000);
    let unknown = safe_harbor(4_000_000, 2_900_000, 0, None, None, Filing::Joint, &p);
    assert_eq!((unknown.required, unknown.shortfall), (None, None));
    let small = safe_harbor(1_000_000, 950_000, 0, Some(1), Some(1), Filing::Single, &p);
    assert!(small.under_minimum && small.installments.is_empty());
}

#[test]
fn phase_outs_round_and_keep_the_floor() {
    // Halfway through: 7,500 less 3,750.
    assert_eq!(
        phased(750_000, 16_550_000, (15_800_000, 1_500_000)),
        375_000
    );
    // Nearly gone, but not below 200.
    assert_eq!(phased(750_000, 17_290_000, (15_800_000, 1_500_000)), 20_000);
    assert_eq!(phased(750_000, 17_300_000, (15_800_000, 1_500_000)), 0);
}

fn household(gross: i64, withheld: Option<i64>) -> Household {
    let job = Job {
        id: "j".into(),
        person_id: "p".into(),
        employer: "Acme".into(),
        first_pay_date: "2027-01-08".into(),
        gross_per_pay: gross,
        ..Job::default()
    };
    let paychecks = withheld
        .map(|federal_tax| Paycheck {
            id: "c".into(),
            job_id: "j".into(),
            pay_date: "2027-01-08".into(),
            gross,
            federal_tax,
            ..Paycheck::default()
        })
        .into_iter()
        .collect();
    let mut data = Household {
        people: vec![Person {
            id: "p".into(),
            name: "P".into(),
            birth_year: 1990,
            ..Person::default()
        }],
        jobs: vec![job],
        paychecks,
        ..Household::default()
    };
    data.preferences.filing = Filing::Single;
    data
}

/// 26 x 4,000 = 104,000; less 16,600 = 87,400.
/// Tax 5,987 + 22% of 35,375 = 13,769.50. Withheld 26 x 500 = 13,000.
#[test]
fn forecast_balance_reserve_and_withholding_step() {
    let mut data = household(400_000, Some(50_000));
    data.preferences.tax_reserve = 50_000;
    let out = project(&data, 2027, day("2027-01-09"));
    assert_eq!(out.total_tax, Some(1_376_950));
    assert_eq!(out.balance, Some(76_950));
    assert_eq!(out.unfunded, Some(26_950));
    assert_eq!(out.remaining_paychecks, 25);
    assert_eq!(out.extra_for_no_balance, Some(3_078));
    assert!(out.safe_harbor.expect("harbor").required.is_none());

    // Two children: 4,600 off the tax, giving a refund.
    data.tax = TaxProfile {
        children: 2,
        ..TaxProfile::default()
    };
    let out = project(&data, 2027, day("2027-01-09"));
    assert_eq!(out.total_tax, Some(916_950));
    assert_eq!(out.balance, Some(-383_050));
    assert_eq!(out.unfunded, Some(0));
}

#[test]
fn unsupported_and_unknown_cases_show_no_figure() {
    let today = day("2027-01-09");
    let out = project(&household(400_000, None), 2027, today);
    assert!(out.total_tax.is_some() && out.balance.is_none() && !out.withheld_because.is_empty());
    let base = household(400_000, Some(50_000));
    let mut cases = vec![base.clone(), base.clone(), base.clone()];
    cases[0].preferences.filing = Filing::Unset;
    cases[1].tax.self_employed = true;
    cases[2].people[0].birth_year = 1950;
    for data in cases {
        let out = project(&data, 2027, today);
        assert!(out.total_tax.is_none() && !out.withheld_because.is_empty());
    }
    assert!(!project(&base, 2028, today).supported);
}

#[test]
fn ira_room_follows_income_and_age() {
    let mut data = household(700_000, Some(100_000));
    data.people[0].roth_ira = 750_000;
    // 182,000 of wages is above the single Roth range.
    let out = project(&data, 2027, day("2027-01-09"));
    assert_eq!((out.ira[0].limit, out.ira[0].roth_allowed), (750_000, 0));
    assert_eq!(out.ira[0].warnings.len(), 1);
}

/// A raise applies from its date only.
#[test]
fn pay_changes_and_vesting() {
    let mut data = household(400_000, Some(50_000));
    let before = project(&data, 2027, day("2027-01-09"))
        .total_tax
        .expect("figure");
    data.jobs[0].changes = vec![crate::PayChange {
        take_home_per_pay: None,
        take_home_estimated: false,
        from: "2027-07-01".into(),
        gross_per_pay: 500_000,
        ..Default::default()
    }];
    let after = project(&data, 2027, day("2027-01-09"));
    assert!(after.total_tax.expect("tax") > before);
    // 13 pays at 4,000 and 13 at 5,000.
    assert_eq!(after.steps[0].amount, 11_700_000);

    let job = &mut data.jobs[0];
    assert_eq!(vested_bp(job, 2027), None);
    job.hire_date = Some("2025-03-01".into());
    job.vesting = vec![
        crate::VestStep {
            years: 2,
            percent_bp: 2_000,
        },
        crate::VestStep {
            years: 3,
            percent_bp: 4_000,
        },
    ];
    assert_eq!(vested_bp(job, 2027), Some(2_000));
}
