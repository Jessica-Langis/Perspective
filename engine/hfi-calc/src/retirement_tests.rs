//! Expected values here are worked by hand from the rules, not taken from the
//! engine. All people and amounts are invented.

#![allow(clippy::unwrap_used)]

use super::*;
use crate::model::{Household, Job, Person as Member};
use crate::social_security as ss;

fn today() -> Date {
    Date::parse("2027-01-01").unwrap()
}

fn rules() -> RetirementRules {
    RetirementRules::load().unwrap()
}

fn member(id: &str, birth_year: i64) -> Member {
    Member {
        id: id.into(),
        name: id.into(),
        birth_year,
        ..Member::default()
    }
}

fn household(filing: Filing, people: &[(&str, i64)]) -> Household {
    let mut h = Household {
        people: people.iter().map(|(id, y)| member(id, *y)).collect(),
        ..Household::default()
    };
    h.preferences.filing = filing;
    h
}

fn person(id: &str) -> PersonPlan {
    PersonPlan {
        person_id: id.into(),
        birth_month: 1,
        retire_age: 65,
        longevity_age: 71,
        claim_months: 804,
        survivor_claim_age: 67,
        ..PersonPlan::default()
    }
}

/// No inflation, no growth, no market noise.
fn flat(people: Vec<PersonPlan>) -> RetirementPlan {
    RetirementPlan {
        people,
        inflation_bp: 0,
        return_before_bp: 0,
        return_after_bp: 0,
        volatility_bp: 0,
        spread_bp: 0,
        runs: 20,
        include_medicare: false,
        health_extra_bp: 0,
        ..RetirementPlan::default()
    }
}

fn account(owner: &str, tax: TaxKind, balance: i64) -> AccountPlan {
    AccountPlan {
        name: "Made-up account".into(),
        owner: owner.into(),
        tax,
        balance,
        ..AccountPlan::default()
    }
}

fn run(h: &Household, plan: &RetirementPlan) -> Analysis {
    analyze(h, plan, &HashMap::new(), today()).unwrap()
}

#[test]
fn primary_insurance_from_an_earnings_record() {
    let rules = rules();
    // Half the average wage every year indexes to half the 2025 average:
    // 36,400.16 x 35 / 420 = 3,033.34, so AIME 3,033.
    // 90% of 1,340 + 32% of 1,693 = 1,747.76, rounded down to 1,747.70.
    let record: Vec<(i64, i64)> = (1986..=2020)
        .map(|y| (y, rules.wage_index(y) / 2))
        .collect();
    let out = ss::primary_insurance(&record, 1965, &rules);
    assert_eq!((out.aime, out.pia), (303_300, 174_770));
    assert_eq!(out.years_counted, 35);
    assert!(out.published_formula);

    // Pay above the wage base does not count.
    let high: Vec<(i64, i64)> = (1986..=2020).map(|y| (y, 100_000_000)).collect();
    let capped: Vec<(i64, i64)> = (1986..=2020).map(|y| (y, rules.wage_base(y))).collect();
    assert_eq!(
        ss::primary_insurance(&high, 1965, &rules),
        ss::primary_insurance(&capped, 1965, &rules)
    );
    // The thirty-sixth best year adds nothing.
    let mut longer = record.clone();
    longer.push((1980, 100));
    assert_eq!(ss::primary_insurance(&longer, 1965, &rules).pia, 174_770);
    // Born later than the published formula: flagged as today's wage level.
    assert!(!ss::primary_insurance(&record, 1990, &rules).published_formula);
}

#[test]
fn claiming_early_and_late() {
    assert_eq!(ss::full_retirement_months(1954), 792);
    assert_eq!(ss::full_retirement_months(1955), 794);
    assert_eq!(ss::full_retirement_months(1959), 802);
    assert_eq!(ss::full_retirement_months(1960), 804);
    assert_eq!(ss::survivor_full_retirement_months(1958), 796);
    assert_eq!(ss::survivor_full_retirement_months(1962), 804);
    let at = |birth, months| ss::retirement_benefit(100_000, birth, months);
    // Full retirement age 67: 70% at 62, 80% at 64, 124% at 70.
    assert_eq!(at(1965, 744), 70_000);
    assert_eq!(at(1965, 768), 80_000);
    assert_eq!(at(1965, 780), 86_660);
    assert_eq!(at(1965, 804), 100_000);
    assert_eq!(at(1965, 840), 124_000);
    assert_eq!(at(1965, 870), 124_000);
    // Full retirement age 66: 75% at 62, 132% at 70.
    assert_eq!(at(1950, 744), 75_000);
    assert_eq!(at(1950, 840), 132_000);
}

#[test]
fn spousal_and_survivor_benefits() {
    // Half of 2,000 at full age; 32.5% of 2,000 at 62; never more for waiting.
    let spouse = |own_pia, own, months| ss::spousal_excess(200_000, own_pia, own, 1965, months);
    assert_eq!(spouse(0, 0, 804), 100_000);
    assert_eq!(spouse(0, 0, 744), 65_000);
    assert_eq!(spouse(0, 0, 840), 100_000);
    assert_eq!(spouse(60_000, 60_000, 804), 40_000);
    // Delayed credits on their own record reduce the top-up.
    assert_eq!(spouse(60_000, 74_400, 840), 25_600);
    assert_eq!(spouse(120_000, 120_000, 804), 0);

    let survivor = |claimed, died, at| ss::survivor_benefit(200_000, 1965, claimed, died, 1965, at);
    assert_eq!(survivor(None, 792, 720), 143_000);
    assert_eq!(survivor(None, 792, 804), 200_000);
    assert_eq!(survivor(None, 792, 719), 0);
    // Claimed at 62 (1,400): the widow limit is 82.5% of 2,000.
    assert_eq!(survivor(Some(744), 900, 804), 165_000);
    // Claimed at 70 (2,480): the survivor keeps the delayed credits.
    assert_eq!(survivor(Some(840), 900, 804), 248_000);

    // $1 for every $2 over 25,560; $1 for every $3 over 67,920.
    let r = rules();
    assert_eq!(
        ss::earnings_withheld(2_000_000, 3_556_000, false, &r),
        500_000
    );
    assert_eq!(
        ss::earnings_withheld(2_000_000, 7_092_000, true, &r),
        100_000
    );
    assert_eq!(
        ss::earnings_withheld(300_000, 9_000_000, false, &r),
        300_000
    );
}

#[test]
fn required_distributions() {
    let r = rules();
    // 1,000,000 / 26.5 at 73, rounded up to the cent.
    assert_eq!(r.required_distribution(100_000_000, 1953, 73), 3_773_585);
    assert_eq!(r.required_distribution(100_000_000, 1953, 72), 0);
    assert_eq!(r.required_distribution(100_000_000, 1960, 74), 0);
    assert_eq!(r.required_distribution(100_000_000, 1960, 75), 4_065_041);
    assert_eq!(r.required_distribution(100_000_000, 1953, 130), 50_000_000);
}

#[test]
fn federal_tax_on_retirement_income() {
    let pack = pack_for(2027).unwrap();
    let r = rules();
    let tax = |year, ordinary, benefits| {
        federal_tax(
            &pack,
            &r,
            Filing::Joint,
            year,
            1.0,
            2,
            ordinary,
            0,
            benefits,
        )
        .tax
    };
    // 85% of 40,000 is taxable. Income 94,000 less 33,200 + 3,400 + 12,000
    // leaves 45,400: 2,560 + 12% of 19,800 = 4,936.
    assert_eq!(tax(2027, 6_000_000, 4_000_000), 493_600);
    // The senior deduction ends after 2028.
    assert_eq!(tax(2029, 6_000_000, 4_000_000), 637_600);
    // Below the first base amount no benefit is taxed.
    assert_eq!(tax(2027, 0, 4_000_000), 0);
}

#[test]
fn spending_runs_out_in_the_expected_year() {
    let h = household(Filing::Single, &[("a", 1962)]);
    let mut plan = flat(vec![person("a")]);
    plan.accounts = vec![account("a", TaxKind::Roth, 10_000_000)];
    plan.spending = 2_000_000;
    let out = run(&h, &plan);
    // 100,000 covers five years of 20,000; ages 70 and 71 go unpaid.
    assert_eq!(out.expected.rows.len(), 7);
    assert_eq!(out.expected.depleted_year, Some(2032));
    assert_eq!(out.expected.total_shortfall, 4_000_000);
    assert_eq!(out.expected.lifetime_tax, 0);
    assert_eq!(out.expected.ending, 0);
    assert_eq!(out.monte_carlo.success_bp, 0);
    assert_eq!(out.monte_carlo.median_depletion, Some(2032));
}

#[test]
fn traditional_withdrawals_are_grossed_up_for_tax() {
    let h = household(Filing::Single, &[("a", 1962)]);
    let mut plan = flat(vec![person("a")]);
    plan.accounts = vec![account("a", TaxKind::Traditional, 100_000_000)];
    plan.spending = 3_000_000;
    let row = run(&h, &plan).expected.rows[0];
    // W - 10% x (W - 24,700) = 30,000, so W = 30,588.89.
    assert!((row.from_traditional - 3_058_889).abs() <= 150, "{row:?}");
    assert!((row.tax - 58_889).abs() <= 20);
    assert_eq!((row.penalty, row.shortfall), (0, 0));
}

#[test]
fn early_withdrawals_and_their_exceptions() {
    let h = household(Filing::Single, &[("a", 1977)]);
    let mut early = person("a");
    early.retire_age = 50;
    early.longevity_age = 50;
    let mut plan = flat(vec![early]);
    plan.spending = 1_000_000;
    plan.accounts = vec![account("a", TaxKind::Traditional, 100_000_000)];
    // W = 10,000 + 10% of W: 11,111.11.
    let row = run(&h, &plan).expected.rows[0];
    assert!((row.from_traditional - 1_111_111).abs() <= 150, "{row:?}");
    assert!((row.penalty - 111_111).abs() <= 20);

    plan.people[0].penalty_exempt = true;
    assert_eq!(run(&h, &plan).expected.rows[0].penalty, 0);

    // Roth: the 5,000 put in comes out free, then earnings bear the 10%.
    plan.people[0].penalty_exempt = false;
    plan.spending = 800_000;
    plan.accounts = vec![AccountPlan {
        basis: 500_000,
        ..account("a", TaxKind::Roth, 2_000_000)
    }];
    let row = run(&h, &plan).expected.rows[0];
    assert!((row.from_roth - 833_333).abs() <= 150, "{row:?}");
    assert!((row.penalty - 33_333).abs() <= 20);

    // Leaving at 56 frees the employer plan, not an IRA.
    let h = household(Filing::Single, &[("a", 1971)]);
    let mut at_56 = person("a");
    at_56.retire_age = 56;
    at_56.longevity_age = 56;
    let mut plan = flat(vec![at_56]);
    plan.spending = 1_000_000;
    plan.accounts = vec![AccountPlan {
        employer_plan: true,
        ..account("a", TaxKind::Traditional, 100_000_000)
    }];
    assert_eq!(run(&h, &plan).expected.rows[0].penalty, 0);
    plan.accounts[0].employer_plan = false;
    assert!(run(&h, &plan).expected.rows[0].penalty > 0);
}

#[test]
fn couple_and_survivor_benefits_are_not_counted_twice() {
    let h = household(Filing::Joint, &[("a", 1960), ("b", 1960)]);
    let mut a = person("a");
    a.retire_age = 67;
    a.longevity_age = 70;
    a.statement_full_age = 200_000;
    let mut b = person("b");
    b.retire_age = 67;
    b.longevity_age = 75;
    let out = run(&h, &flat(vec![a, b]));
    let at = |year| {
        out.expected
            .rows
            .iter()
            .find(|r| r.year == year)
            .unwrap()
            .social_security
    };
    // Worker 24,000 plus spouse 12,000.
    assert_eq!(at(2027), 3_600_000);
    assert_eq!(at(2030), 3_600_000);
    // Widowed: the survivor gets the worker's 24,000, not both.
    assert_eq!(at(2031), 2_400_000);
    assert_eq!(out.benefits[1].spousal_monthly, 100_000);
    assert_eq!(out.benefits[1].survivor_monthly, 200_000);
    assert_eq!(out.benefits[0].ages.len(), 9);
    assert_eq!(out.benefits[0].ages[0].monthly, 140_000);
}

#[test]
fn contribution_limits_hold_across_employers() {
    let pack = pack_for(2027).unwrap();
    let mut h = household(Filing::Single, &[("a", 1987)]);
    let job = |id: &str| Job {
        id: id.into(),
        person_id: "a".into(),
        frequency: crate::model::Frequency::Monthly,
        first_pay_date: "2027-01-15".into(),
        gross_per_pay: 1_000_000,
        plan: Plan::K401,
        traditional_bp: 2_000,
        ..Job::default()
    };
    h.jobs = vec![job("one"), job("two")];
    // Each would defer 24,000; the person's 2027 limit is 25,500.
    let saving = saving_for(&h, &pack, "a", 40);
    assert_eq!(saving.traditional + saving.roth, 2_550_000);
    assert_eq!(saving_for(&h, &pack, "a", 62).traditional, 3_725_000);
}

#[test]
fn accounts_are_counted_once_and_from_the_books() {
    let h = household(Filing::Single, &[("a", 1962)]);
    let mut plan = flat(vec![person("a")]);
    let linked = AccountPlan {
        account_id: "k".into(),
        balance: 999,
        ..account("a", TaxKind::Traditional, 0)
    };
    plan.accounts = vec![linked.clone()];
    let books = HashMap::from([("k".to_string(), 5_000_000)]);
    let out = analyze(&h, &plan, &books, today()).unwrap();
    assert_eq!(out.traditional, 5_000_000);
    plan.accounts = vec![linked.clone(), linked];
    assert!(analyze(&h, &plan, &books, today())
        .unwrap_err()
        .contains("only once"));
}

#[test]
fn simulations_repeat_and_bad_early_years_hurt_most() {
    let h = household(Filing::Single, &[("a", 1962)]);
    let mut p = person("a");
    p.longevity_age = 95;
    let mut plan = RetirementPlan {
        people: vec![p],
        accounts: vec![account("a", TaxKind::Traditional, 80_000_000)],
        spending: 4_000_000,
        runs: 200,
        ..RetirementPlan::default()
    };
    let first = run(&h, &plan);
    let again = run(&h, &plan);
    assert_eq!(first.monte_carlo, again.monte_carlo);
    assert!(first.monte_carlo.success_bp > 0 && first.monte_carlo.success_bp < 10_000);
    assert!(first.conservative.ending <= first.expected.ending);
    assert!(first.expected.ending <= first.optimistic.ending);
    let shortfall = |r: &Run| (r.total_shortfall, -r.ending);
    assert!(shortfall(&first.stress[0]) >= shortfall(&first.stress[1]));
    assert!(shortfall(&first.stress[1]) >= shortfall(&first.expected));

    plan.seed += 1;
    assert_ne!(run(&h, &plan).monte_carlo, first.monte_carlo);

    // With no volatility every path is the expected one.
    plan.volatility_bp = 0;
    let steady = run(&h, &plan);
    assert_eq!(steady.monte_carlo.ending_low, steady.expected.ending);
    assert_eq!(steady.monte_carlo.ending_high, steady.expected.ending);
}

#[test]
fn conversions_move_money_and_are_taxed() {
    let h = household(Filing::Single, &[("a", 1962)]);
    let mut plan = flat(vec![person("a")]);
    plan.accounts = vec![
        account("a", TaxKind::Traditional, 10_000_000),
        account("a", TaxKind::Taxable, 2_000_000),
    ];
    plan.conversion = Conversion {
        from_year: 2027,
        to_year: 2027,
        annual: 4_000_000,
    };
    let out = run(&h, &plan);
    let row = out.expected.rows[0];
    assert_eq!(row.conversion, 4_000_000);
    // 40,000 less 24,700 is 15,300: 1,280 + 12% of 2,500 = 1,580, paid from
    // the taxable account.
    assert_eq!(row.tax, 158_000);
    assert_eq!(row.from_taxable, 158_000);
    assert_eq!(
        (row.traditional, row.roth, row.taxable),
        (6_000_000, 4_000_000, 1_842_000)
    );
}

#[test]
fn missing_settings_are_refused() {
    let h = household(Filing::Unset, &[("a", 1962)]);
    let plan = flat(vec![person("a")]);
    assert!(analyze(&h, &plan, &HashMap::new(), today())
        .unwrap_err()
        .contains("filing status"));
    assert!(RetirementPlan::default().validate().is_err());
    let mut bad = plan.clone();
    bad.people[0].claim_months = 700;
    assert!(bad.validate().is_err());
}

#[test]
fn pay_earned_before_retiring_mid_year_is_not_spent_twice() {
    let mut h = household(Filing::Single, &[("a", 1962)]);
    h.jobs = vec![Job {
        id: "j".into(),
        person_id: "a".into(),
        frequency: crate::model::Frequency::Monthly,
        first_pay_date: "2027-01-15".into(),
        gross_per_pay: 500_000,
        ..Job::default()
    }];
    let mut p = person("a");
    p.birth_month = 7;
    let mut plan = flat(vec![p]);
    plan.accounts = vec![account("a", TaxKind::Roth, 100_000_000)];
    plan.spending = 2_400_000;
    let row = run(&h, &plan).expected.rows[0];
    // Half a year retired: 12,000, all from savings.
    assert_eq!((row.earned, row.spending), (3_000_000, 1_200_000));
    assert!((row.from_roth - 1_200_000).abs() <= 150, "{row:?}");
}

/// AT-13a: the worked examples printed in 20 CFR Part 404 (2025 edition).
#[test]
fn at13a_regulation_examples() {
    // 404.410(a): Alex, full age 65 and 8 months, claims at 62.
    assert_eq!(ss::retirement_benefit(98_050, 1941, 744), 75_170);
    // 404.410(b): Ashley's 412.40 wife's benefit taken 28 months early.
    assert_eq!(ss::full_retirement_months(1939), 784);
    assert_eq!(ss::spousal_excess(82_480, 0, 0, 1939, 756), 33_220);
    // 404.410(c): Ms. Bogle's 785.70 widow's benefit taken 16 months early.
    assert_eq!(ss::survivor_full_retirement_months(1941), 784);
    assert_eq!(
        ss::survivor_benefit(78_570, 1915, None, 700, 1941, 768),
        72_970
    );
    // 404.313: Alan, born January 1933, waits a year past 65.
    assert_eq!(ss::retirement_benefit(78_260, 1933, 792), 82_560);
    // 404.338: the widow limit is 82 1/2 percent.
    assert_eq!(
        ss::survivor_benefit(100_000, 1950, Some(744), 900, 1950, 792),
        82_500
    );
    // 404.211: Ms. A reaches 62 in 1979; 23 computation years give AIME 903.
    let earned = [
        3200, 3400, 3300, 3600, 3700, 3700, 4000, 4200, 4400, 4500, 2800, 2200, 0, 0, 3700, 4500,
        5400, 6200, 6900, 7300, 7500, 7800, 8200, 9000, 9900, 11100, 9900, 11000,
    ];
    let record: Vec<(i64, i64)> = earned
        .iter()
        .zip(1951..)
        .map(|(dollars, year)| (year, dollars * 100))
        .collect();
    let out = ss::primary_insurance(&record, 1917, &rules());
    assert_eq!((out.aime, out.years_counted), (90_300, 23));
    // 90% of 180 plus 32% of 723, rounded down to the dime.
    assert_eq!(out.pia, 39_330);
}

/// The reference implementation's cases (Open Social Security, MIT:
/// benefit.service.spec.ts), for someone whose full age is 67.
#[test]
fn at13a_reference_implementation_cases() {
    let at = |months| ss::retirement_benefit(100_000, 1965, months);
    assert_eq!(at(804 - 60), 70_000);
    assert_eq!(at(804 - 24), 86_660);
    assert_eq!(at(804 + 12), 108_000);
    // Survivor at 60: 71.5%. With 74 months from 60 to full age, 24 early.
    let widow = |birth, at| ss::survivor_benefit(100_000, 1900, None, 700, birth, at);
    assert_eq!(widow(1962, 720), 71_500);
    assert_eq!(ss::survivor_full_retirement_months(1957), 794);
    assert_eq!(widow(1957, 770), 90_750);
    assert_eq!(widow(1957, 794), 100_000);
}

/// The stored bend points follow from the wage index by the published method.
#[test]
fn bend_points_agree_with_the_wage_index() {
    let r = rules();
    for year in 1979..=2027 {
        let scaled = |base: i64| {
            let top = i128::from(base) * i128::from(r.wage_index(year - 2));
            let bottom = i128::from(r.wage_index(1977));
            ((2 * top + bottom) / (2 * bottom)) as i64 * 100
        };
        assert_eq!(r.bend_points(year), (scaled(180), scaled(1085)), "{year}");
    }
}

#[test]
fn medicare_premiums_follow_income_two_years_back() {
    let r = rules();
    assert_eq!(r.medicare_monthly(11_200_000, false, false), 20_940);
    assert_eq!(
        r.medicare_monthly(11_200_001, false, false),
        20_940 + 8_370 + 1_540
    );
    assert_eq!(
        r.medicare_monthly(50_000_000, false, false),
        20_940 + 50_240 + 9_640
    );
    assert_eq!(r.medicare_monthly(22_400_000, true, false), 20_940);
    assert_eq!(
        r.medicare_monthly(20_000_000, false, true),
        20_940 + 46_060 + 8_830
    );

    let mut h = household(Filing::Single, &[("a", 1962)]);
    h.tax.prior_year_agi = Some(15_000_000);
    let mut plan = flat(vec![person("a")]);
    plan.include_medicare = true;
    plan.accounts = vec![account("a", TaxKind::Roth, 100_000_000)];
    let rows = run(&h, &plan).expected.rows;
    // (209.40 + 209.40 + 39.70) x 12 for two years, then 209.40 x 12.
    assert_eq!(rows[0].premiums, 550_200);
    assert_eq!(rows[1].premiums, 550_200);
    assert_eq!(rows[2].premiums, 251_280);
    assert!((rows[2].from_roth - 251_280).abs() <= 150);
}

/// Medicare waits only for cover through current work.
#[test]
fn medicare_start_depends_on_coverage_at_work() {
    let h = household(Filing::Joint, &[("a", 1960), ("b", 1961)]);
    let premiums = |a: &dyn Fn(&mut PersonPlan), b: &dyn Fn(&mut PersonPlan)| {
        let mut first = person("a");
        let mut second = person("b");
        first.retire_age = 66;
        second.retire_age = 70;
        a(&mut first);
        b(&mut second);
        let mut plan = flat(vec![first, second]);
        plan.include_medicare = true;
        run(&h, &plan).expected.rows[0].premiums
    };
    // 2027: a is 67 and retired, b is 66 and working.
    let alone = premiums(&|_| {}, &|_| {});
    assert_eq!(alone, 12 * 20_940);
    assert_eq!(premiums(&|p| p.on_spouse_plan = true, &|_| {}), 0);
    assert_eq!(
        premiums(&|_| {}, &|p| p.coverage_while_working =
            Coverage::NotQualifying),
        2 * 12 * 20_940
    );
}
