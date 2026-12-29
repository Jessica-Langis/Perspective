//! AT-14a: hard rules are never broken. AT-14b: what cannot be done is
//! explained. Then a synthetic household over several years.

#![allow(clippy::unwrap_used)]

use super::*;
use crate::model::{Job, MatchTier, Person, Plan, TaxProfile};
use crate::plan::{Bucket, Debt, DebtTerms};
use crate::retirement::{AccountPlan, PersonPlan, TaxKind};
use crate::wealth::{Assumptions, Invested};
use std::collections::BTreeMap;

fn household() -> Household {
    let job = |id: &str, person: &str, gross, supplemental| Job {
        id: id.into(),
        person_id: person.into(),
        employer: id.into(),
        first_pay_date: "2027-01-08".into(),
        gross_per_pay: gross,
        supplemental,
        plan: if supplemental { Plan::None } else { Plan::K401 },
        traditional_bp: if supplemental { 0 } else { 200 },
        match_tiers: if supplemental {
            Vec::new()
        } else {
            vec![MatchTier {
                rate_bp: 10_000,
                up_to_bp: 500,
            }]
        },
        ..Job::default()
    };
    let person = |id: &str, name: &str, birth_year| Person {
        id: id.into(),
        name: name.into(),
        birth_year,
        ..Person::default()
    };
    let mut data = Household {
        people: vec![person("a", "Alex", 1966), person("b", "Blair", 1970)],
        jobs: vec![
            job("Northwind", "a", 420_000, false),
            job("Contoso", "b", 300_000, false),
            job("Weekend Co", "a", 90_000, true),
        ],
        tax: TaxProfile {
            // A large bill that withholding does not cover.
            other_income: 4_000_000,
            state: "WA".into(),
            ..TaxProfile::default()
        },
        ..Household::default()
    };
    data.preferences.filing = crate::model::Filing::Joint;
    data.paychecks = data
        .jobs
        .iter()
        .map(|j| crate::model::Paycheck {
            id: j.id.clone(),
            job_id: j.id.clone(),
            pay_date: "2027-01-08".into(),
            gross: j.gross_per_pay,
            federal_tax: j.gross_per_pay / 10,
            ..crate::model::Paycheck::default()
        })
        .collect();
    data
}

struct World {
    house: Household,
    debts: Vec<Debt>,
    goals: Vec<Bucket>,
    spend: BTreeMap<String, i64>,
    one_off: Vec<(String, String, i64)>,
    items: BTreeMap<String, i64>,
    extra: i64,
    opening: i64,
}

fn debt(name: &str, owed: i64, apr_bp: i64, minimum: i64, excluded: bool) -> Debt {
    Debt {
        name: name.into(),
        owed,
        terms: DebtTerms {
            apr_bp,
            minimum,
            due_day: 1,
            excluded,
            ..DebtTerms::default()
        },
        starts: 0,
    }
}

impl World {
    fn new() -> Self {
        Self {
            house: household(),
            debts: vec![
                debt("Card", 1_800_000, 2_400, 45_000, false),
                debt("Car", 2_200_000, 700, 52_000, false),
                debt("Family loan", 1_000_000, 0, 10_000, true),
            ],
            goals: vec![Bucket {
                id: "kept".into(),
                name: "Protected reserve".into(),
                kind: "protected".into(),
                target: 500_000,
                allocated: 500_000,
                priority: 1,
                ..Bucket::default()
            }],
            spend: BTreeMap::new(),
            one_off: vec![("roof".into(), "2028-06-01".into(), 1_800_000)],
            items: BTreeMap::new(),
            extra: 250_000,
            opening: 600_000,
        }
    }

    fn run(&self, settings: &OptimizeSettings, mode: Mode) -> Optimization {
        let plan = RetirementPlan {
            people: ["a", "b"]
                .map(|id| PersonPlan {
                    person_id: id.into(),
                    birth_month: 6,
                    retire_age: 65,
                    longevity_age: 92,
                    claim_months: 804,
                    survivor_claim_age: 67,
                    statement_full_age: 260_000,
                    ..PersonPlan::default()
                })
                .to_vec(),
            accounts: vec![AccountPlan {
                name: "Old 401(k)".into(),
                owner: "a".into(),
                tax: TaxKind::Traditional,
                balance: 40_000_000,
                ..AccountPlan::default()
            }],
            spending: 9_000_000,
            runs: 50,
            ..RetirementPlan::default()
        };
        let balances = HashMap::new();
        let mut input = input_for(self, settings);
        input.mode = mode;
        input.retirement = Some((&plan, &balances));
        optimize(&input)
    }
}

fn input_for<'a>(world: &'a World, settings: &'a OptimizeSettings) -> Input<'a> {
    Input {
        base: Base {
            household: &world.house,
            today: Date::parse("2027-01-10").unwrap(),
            debts: &world.debts,
            unknown_debts: &[],
            goals: &world.goals,
            extra: world.extra,
            strategy: Strategy::Avalanche,
            savings_share_bp: 2_000,
            quick_win_limit: 100_000,
            opening: world.opening,
            baseline: 1_100_000,
            spending: 700_000,
            minimums: 107_000,
            tax_alone: 0,
            goal_need: 0,
            supplemental_share_bp: 10_000,
            category_spend: &world.spend,
            one_off: &world.one_off,
            set_aside_paid: &[],
            monthly_items: &world.items,
            invested: Invested {
                brokerage: 2_000_000,
                retirement: 40_000_000,
                ..Invested::default()
            },
            assumptions: Assumptions {
                brokerage_bp: 500,
                retirement_bp: 600,
                ..Assumptions::default()
            },
            net_worth: 40_000_000,
        },
        settings,
        mode: Mode::Advisory,
        liquidity_months: 3,
        floor: 200_000,
        retirement: None,
    }
}

#[test]
fn at14_an_integrated_household_over_several_years() {
    let world = World::new();
    let settings = OptimizeSettings {
        priorities: vec![Priority::Debt, Priority::Retirement],
        events: vec![
            Event {
                id: "car".into(),
                include: true,
                after: After::DebtFree,
                delay_months: 2,
                change: Change {
                    kind: Kind::Financed,
                    label: "Next car".into(),
                    amount: 3_000_000,
                    down_payment: 600_000,
                    rate_bp: 600,
                    loan_months: 48,
                    asset: "vehicle".into(),
                    ..Change::default()
                },
                ..Event::default()
            },
            Event {
                id: "trip".into(),
                include: true,
                after: After::Event,
                event_id: "car".into(),
                delay_months: 6,
                change: Change {
                    kind: Kind::OneTime,
                    amount: 500_000,
                    ..Change::default()
                },
                ..Event::default()
            },
        ],
        sales: vec![Sale {
            label: "Fund shares".into(),
            date: "2027-03-01".into(),
            value: 1_500_000,
            basis: 500_000,
            held_over_a_year: true,
            ..Sale::default()
        }],
        ..OptimizeSettings::default()
    };
    settings.validate().unwrap();
    let out = world.run(&settings, Mode::Optimization);
    assert!(out.feasible, "{:?}", out.infeasible);

    // AT-14a.
    assert_eq!(out.recommended.shortfall, 0);
    assert_eq!(out.employers.len(), 2);
    assert!(out.recommended.late_goals.is_empty());
    assert!(
        out.events.iter().all(|e| e.date.is_some()),
        "{:?}",
        out.events
    );
    assert!(out.events[0].date < out.events[1].date);

    let ids: Vec<&str> = out.recommendations.iter().map(|r| r.id).collect();
    for id in [
        "allocation",
        "contributions",
        "tax",
        "claiming",
        "retireDate",
    ] {
        assert!(ids.contains(&id), "{id} missing from {ids:?}");
    }
    for r in &out.recommendations {
        for text in [&r.action, &r.why, &r.short_term, &r.long_term, &r.method] {
            assert!(!text.is_empty(), "{} is incomplete", r.id);
        }
        assert!(
            !r.tradeoffs.is_empty() && !r.assumptions.is_empty(),
            "{}",
            r.id
        );
    }
    // One recommendation allocates the spare money.
    assert_eq!(ids.iter().filter(|i| **i == "allocation").count(), 1);
    assert_eq!(out.stress.len(), 9);
    assert!(out
        .stress
        .iter()
        .any(|e| e.name.contains("supplemental job ends") && e.name.contains("surprise")));
    assert!(out
        .sensitivity
        .windows(2)
        .all(|w| w[0].spread >= w[1].spread));
    assert!(!out.retirement_sensitivity.is_empty());
    let sale = &out.sales[0];
    assert_eq!(sale.gain, 1_000_000);
    assert!(sale.federal_tax.unwrap() > 0);
    assert_eq!(sale.state_tax, 0);

    // The same inputs give the same answer, and nothing was changed.
    let again = world.run(&settings, Mode::Optimization);
    assert_eq!(again.recommended.net_worth_5y, out.recommended.net_worth_5y);
    assert_eq!(world.debts[0].owed, 1_800_000);
}

#[test]
fn owner_priorities_decide_between_plans() {
    let world = World::new();
    let with = |first| {
        world
            .run(
                &OptimizeSettings {
                    priorities: vec![first],
                    ..OptimizeSettings::default()
                },
                Mode::Advisory,
            )
            .recommended
    };
    let (debt_first, saving_first) = (with(Priority::Debt), with(Priority::Savings));
    assert!(debt_first.interest_5y < saving_first.interest_5y);
    assert!(saving_first.savings_1y > debt_first.savings_1y);
}

#[test]
fn job_loss_shows_up_under_stress_and_modes_limit_what_is_said() {
    let mut world = World::new();
    world.extra = 60_000;
    world.opening = 0;
    let out = world.run(&OptimizeSettings::default(), Mode::Informational);
    let lost = out
        .stress
        .iter()
        .find(|e| e.name.contains("Northwind"))
        .unwrap();
    assert!(lost.result.shortfall > 0 && lost.net_worth_change < 0);
    assert!(out
        .recommendations
        .iter()
        .all(|r| r.action.is_empty() && r.alternatives.is_empty()));
    let advised = world.run(&OptimizeSettings::default(), Mode::Advisory);
    assert!(advised
        .recommendations
        .iter()
        .all(|r| r.alternatives.len() <= 1));
}

#[test]
fn at14b_what_cannot_be_done_is_explained() {
    let mut world = World::new();
    world.extra = -80_000;
    world.opening = 0;
    let out = world.run(&OptimizeSettings::default(), Mode::Optimization);
    assert!(!out.feasible);
    let why = out.infeasible.join(" ");
    assert!(why.contains("no spare money"), "{why}");
    assert!(why.contains("runs short"), "{why}");
    assert!(why.contains("minimum liquid money"), "{why}");
    // No plan adds to the shortfall that is already there.
    assert!(out.recommended.shortfall <= out.current.shortfall);

    assert!(OptimizeSettings {
        priorities: vec![Priority::Debt, Priority::Debt],
        ..OptimizeSettings::default()
    }
    .validate()
    .is_err());
}

/// An event waiting on the debts is dated on each plan's own path.
#[test]
fn conditional_events_follow_the_plan_being_judged() {
    let world = World::new();
    let date_with = |share_bp| {
        let settings = OptimizeSettings {
            events: vec![Event {
                id: "trip".into(),
                include: true,
                after: After::DebtFree,
                change: Change {
                    kind: Kind::OneTime,
                    amount: 100_000,
                    ..Change::default()
                },
                ..Event::default()
            }],
            ..OptimizeSettings::default()
        };
        let input = input_for(&world, &settings);
        let c = vec![Change {
            kind: Kind::Allocation,
            savings_share_bp: Some(share_bp),
            strategy: "avalanche".into(),
            ..Change::default()
        }];
        let mut base = input.base.clone();
        let fund = [Bucket {
            id: "f".into(),
            kind: "emergency".into(),
            target: 10_000_000,
            ..Bucket::default()
        }];
        base.goals = &fund;
        project_plan(&base, &c, &settings.events, 200_000).events[0]
            .date
            .clone()
    };
    assert!(date_with(0) < date_with(9_000));
}

/// Liquid money is judged in every month, not only when first reached.
#[test]
fn a_later_dip_below_the_minimum_is_reported() {
    let mut world = World::new();
    world.one_off = vec![("works".into(), "2029-06-01".into(), 30_000_000)];
    let out = world.run(&OptimizeSettings::default(), Mode::Optimization);
    assert!(out.months_below > 0);
    assert!(out.lowest_liquid < out.liquidity_target);
    assert!(!out.feasible);
    assert!(out.infeasible.join(" ").contains("falls below the minimum"));
}

#[test]
fn unknown_income_is_not_zero_income() {
    let world = World::new();
    let settings = OptimizeSettings::default();
    let mut input = input_for(&world, &settings);
    input.base.baseline = 0;
    let out = optimize(&input);
    assert!(!out.feasible && out.recommendations.iter().all(|r| r.id != "allocation"));
    assert!(out.infeasible[0].contains("unknown"));
}

/// A person's limit is shared by their employers.
#[test]
fn extra_contributions_stay_within_the_shared_limit() {
    let mut world = World::new();
    world.house.jobs[1].person_id = "a".into();
    for job in &mut world.house.jobs[..2] {
        job.gross_per_pay = 900_000;
        job.traditional_bp = 500;
    }
    let settings = OptimizeSettings::default();
    let input = input_for(&world, &settings);
    let rows = employer_rows(&input.base);
    // 24,500 plus the catch-up, less 5% of two 234,000 salaries.
    assert_eq!(rows[0].deferral_room, rows[1].deferral_room);
    let pack = pack_for(2027).unwrap();
    let limit = pack.deferral_limit(61);
    for option in contribution_options(&input.base, &rows) {
        let total: i64 = world.house.jobs[..2]
            .iter()
            .map(|j| {
                let bp = option
                    .changes
                    .iter()
                    .find(|c| c.job_id == j.id)
                    .map_or(j.traditional_bp, |c| c.traditional_bp);
                crate::percent_of(j.gross_per_pay * 26, bp)
            })
            .sum();
        assert!(total <= limit, "{}: {total} over {limit}", option.label);
    }
}

/// A missing paycheck gives a labelled range, and missing pay gives nothing.
#[test]
fn provisional_tax_is_labelled_and_missing_pay_is_not_zero() {
    let mut house = household();
    house.paychecks.retain(|p| p.job_id != "Contoso");
    let today = Date::parse("2027-01-10").unwrap();
    let p = crate::projection::project(&house, 2027, today);
    assert!(p.balance.is_none());
    let range = p.provisional.clone().unwrap();
    assert_eq!(range.jobs, vec!["Contoso".to_string()]);
    assert!(range.assumed_withholding > 0);
    assert_eq!(range.at_most - range.assumed_withholding, range.estimate);
    assert_eq!(p.still_owed(), Some((range.estimate, true)));

    house.jobs[1].gross_per_pay = 0;
    let p = crate::projection::project(&house, 2027, today);
    assert!(p.total_tax.is_none() && p.still_owed().is_none());
    assert!(p.withheld_because.join(" ").contains("income is unknown"));
}

/// Run by hand with `--release -- --ignored --nocapture` for the 15D record.
#[test]
#[ignore = "benchmark"]
fn optimizer_benchmark() {
    let event = |id: &str| Event {
        id: id.into(),
        include: true,
        after: After::DebtFree,
        change: Change {
            kind: Kind::OneTime,
            amount: 100_000,
            ..Change::default()
        },
        ..Event::default()
    };
    let cases = [
        ("no events", Vec::new()),
        ("1 conditional event", vec![event("a")]),
        (
            "5 conditional events",
            ["a", "b", "c", "d", "e"].map(event).to_vec(),
        ),
    ];
    let world = World::new();
    for (name, events) in cases {
        let settings = OptimizeSettings {
            events,
            ..OptimizeSettings::default()
        };
        let started = std::time::Instant::now();
        let out = world.run(&settings, Mode::Optimization);
        println!(
            "{name}: {} plans in {:?}",
            out.candidates,
            started.elapsed()
        );
    }
}

/// A debt whose payment is unknown is not a debt with no payment.
#[test]
fn a_debt_without_terms_blocks_the_plan() {
    let world = World::new();
    let settings = OptimizeSettings::default();
    let unknown = vec!["Store card".to_string()];
    let mut input = input_for(&world, &settings);
    input.base.unknown_debts = &unknown;
    let out = optimize(&input);
    assert!(!out.feasible && out.candidates == 0);
    assert!(out.recommendations.iter().all(|r| r.id != "allocation"));
    assert!(out.infeasible[0].contains("Store card"));
    assert!(out.recommended.debt_free.is_none());
}
