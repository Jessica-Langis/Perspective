//! Ported from hfi-storage. Keep the arithmetic identical to the desktop app.

use crate::world::World;
use hfi_calc::budget::{self, baseline_in, supplemental_pay, target_in, Budget, Target};
use hfi_calc::cashflow::{self, Forecast, Schedule, ScheduleKind};
use hfi_calc::guidance::{guidance, Facts, Goal};
use hfi_calc::limits::Status;
use hfi_calc::plan::{feasibility, simulate, Debt, DebtTerms, Feasibility, Outcome, Run, Strategy};
use hfi_calc::scenario::{compare, outlook, retirement_per_month, Base, Outlook};
use hfi_calc::wealth::{self, invested_now, Ledger};
use hfi_calc::model::{Household, PayKind};
use hfi_calc::schedule::pay_dates;
use hfi_calc::Date;
use hfi_ledger::spending::{self, Category, Entry};
use hfi_ledger::{insights, Kind};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

const UNKNOWN_TERMS: &str = "Some debts have no terms entered";

struct Ctx<'a> {
    w: &'a World,
    today: Date,
    month: String,
    balances: HashMap<&'a str, i64>,
    entries: Vec<Entry>,
    categories: Vec<Category>,
}

impl<'a> Ctx<'a> {
    fn new(w: &'a World) -> Result<Self, String> {
        let today = Date::parse(&w.today).ok_or("today must be YYYY-MM-DD")?;
        let month = if w.month.is_empty() { today.text()[..7].to_string() } else { w.month.clone() };
        let mut balances: HashMap<&str, i64> = HashMap::new();
        let mut order: Vec<&hfi_ledger::Txn> = w.txns.iter().filter(|t| !t.voided).collect();
        order.sort_by(|a, b| a.date.cmp(&b.date));
        let categories: Vec<Category> = w
            .accounts
            .iter()
            .filter(|a| matches!(a.kind, Kind::Income | Kind::Expense))
            .map(|a| Category {
                id: a.id.clone(),
                name: a.name.clone(),
                income: a.kind == Kind::Income,
                necessity: a.necessity.clone(),
            })
            .collect();
        let income: HashMap<&str, bool> =
            categories.iter().map(|c| (c.id.as_str(), c.income)).collect();
        let names: HashMap<&str, &str> =
            w.accounts.iter().map(|a| (a.id.as_str(), a.name.as_str())).collect();
        let mut entries = Vec::new();
        for t in order {
            let money = t
                .postings
                .iter()
                .rev()
                .find(|p| !income.contains_key(p.account_id.as_str()))
                .and_then(|p| names.get(p.account_id.as_str()))
                .map_or(String::new(), |n| n.to_string());
            for p in &t.postings {
                *balances.entry(p.account_id.as_str()).or_insert(0) += p.amount;
                if let Some(is_income) = income.get(p.account_id.as_str()) {
                    entries.push(Entry {
                        txn_id: t.id.clone(),
                        date: t.date.clone(),
                        description: t.description.clone(),
                        account: money.clone(),
                        category_id: p.account_id.clone(),
                        amount: if *is_income { -p.amount } else { p.amount },
                    });
                }
            }
        }
        Ok(Self { w, today, month, balances, entries, categories })
    }

    fn balance(&self, id: &str) -> i64 {
        self.balances.get(id).copied().unwrap_or(0)
    }

    fn is_income(&self, id: &str) -> bool {
        self.categories.iter().any(|c| c.id == id && c.income)
    }

    fn current_targets(&self, month: &str) -> Vec<Target> {
        self.w
            .targets
            .iter()
            .map(|t| t.category_id.as_str())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .filter_map(|id| target_in(&self.w.targets, id, month).cloned())
            .collect()
    }

    fn cash_forecast(&self) -> Forecast {
        let w = self.w;
        let done: BTreeSet<(String, String)> = w.done.iter().cloned().collect();
        let targets = self.current_targets(&self.today.text()[..7]);
        let mut accounts = Vec::new();
        let mut liabilities = Vec::new();
        for a in &w.accounts {
            match (a.kind, a.subtype.as_str()) {
                (Kind::Asset, "checking" | "cash") => accounts.push(cashflow::Account {
                    id: a.id.clone(),
                    name: a.name.clone(),
                    balance: self.balance(&a.id),
                }),
                (Kind::Liability, subtype) if !subtype.is_empty() => {
                    liabilities.push(cashflow::Liability {
                        card: subtype == "creditCard",
                        id: a.id.clone(),
                        name: a.name.clone(),
                        owed: -self.balance(&a.id),
                        ..cashflow::Liability::default()
                    })
                }
                _ => {}
            }
        }
        for terms in &w.debt_terms {
            if let Some(debt) = liabilities.iter_mut().find(|l| l.id == terms.account_id) {
                debt.minimum = terms.minimum;
                debt.due_day = terms.due_day;
                debt.pay_in_full = terms.pay_in_full;
                if !terms.statement_date.is_empty() {
                    debt.statement = Some(cashflow::Statement {
                        balance: terms.statement_balance,
                        minimum: terms.statement_minimum,
                        due: terms.statement_due.clone(),
                    });
                    let today = self.today.text();
                    debt.paid_since = w
                        .txns
                        .iter()
                        .filter(|t| !t.voided && t.date > terms.statement_date && t.date <= today)
                        .flat_map(|t| &t.postings)
                        .filter(|p| p.account_id == debt.id && p.amount > 0)
                        .map(|p| p.amount)
                        .sum();
                }
            }
        }
        let mut goal_cash = 0;
        let mut covered = BTreeMap::new();
        for bucket in &w.buckets {
            let spendable =
                bucket.account_id.is_empty() || accounts.iter().any(|a| a.id == bucket.account_id);
            if !spendable {
                continue;
            }
            goal_cash += bucket.allocated;
            if !bucket.planned_cost_id.is_empty() {
                *covered.entry(bucket.planned_cost_id.clone()).or_insert(0) += bucket.allocated;
            }
        }
        let expense: BTreeSet<&str> = w
            .accounts
            .iter()
            .filter(|a| a.kind == Kind::Expense)
            .map(|a| a.id.as_str())
            .collect();
        let mut order: Vec<&hfi_ledger::Txn> = w.txns.iter().filter(|t| !t.voided).collect();
        order.sort_by(|a, b| a.date.cmp(&b.date));
        let posted: Vec<cashflow::Posted> = order
            .iter()
            .flat_map(|t| {
                let categories: Vec<String> = t
                    .postings
                    .iter()
                    .filter(|p| expense.contains(p.account_id.as_str()))
                    .map(|p| p.account_id.clone())
                    .collect();
                t.postings
                    .iter()
                    .filter(|p| accounts.iter().any(|a| a.id == p.account_id))
                    .map(move |p| cashflow::Posted {
                        txn_id: t.id.clone(),
                        date: t.date.clone(),
                        account_id: p.account_id.clone(),
                        amount: p.amount,
                        categories: categories.clone(),
                        income: t.postings.iter().any(|p| self.is_income(&p.account_id)),
                    })
            })
            .collect();
        // Interest and escrow inside a debt payment are already in the payment.
        let kind = |id: &str| w.accounts.iter().find(|a| a.id == id).map(|a| a.kind);
        let debt_payments: BTreeSet<&str> = w
            .txns
            .iter()
            .filter(|t| {
                t.postings.iter().any(|p| p.amount > 0 && kind(&p.account_id) == Some(Kind::Liability))
                    && t.postings.iter().any(|p| p.amount < 0 && kind(&p.account_id) == Some(Kind::Asset))
            })
            .map(|t| t.id.as_str())
            .collect();
        let spending: Vec<cashflow::Spent> = self
            .entries
            .iter()
            .filter(|e| !self.is_income(&e.category_id) && !debt_payments.contains(e.txn_id.as_str()))
            .map(|e| cashflow::Spent {
                txn_id: e.txn_id.clone(),
                date: e.date.clone(),
                category_id: e.category_id.clone(),
                amount: e.amount,
            })
            .collect();
        cashflow::forecast(&cashflow::Inputs {
            household: &w.household,
            schedules: &w.schedules,
            done: &done,
            planned: &w.planned,
            targets: &targets,
            accounts: &accounts,
            liabilities: &liabilities,
            posted: &posted,
            spending: &spending,
            settings: &w.cash_settings,
            floor: w.budget_settings.floor,
            reserved: w.budget_settings.other_reserved + goal_cash,
            covered: &covered,
            today: self.today,
        })
    }

    fn history(&self) -> BTreeMap<String, i64> {
        self.w.baselines.iter().map(|r| (r.from_month.clone(), r.amount)).collect()
    }

    /// `cash` supplies the single safe-to-spend figure.
    fn budget(&self, month: &str, cash: &Forecast) -> Result<Budget, String> {
        let w = self.w;
        let categories: Vec<(String, String)> = self
            .categories
            .iter()
            .filter(|c| !c.income)
            .map(|c| (c.id.clone(), c.name.clone()))
            .collect();
        let mut charges: BTreeMap<(String, String), u32> = BTreeMap::new();
        let mut actuals: BTreeMap<(String, String), i64> = BTreeMap::new();
        for e in &self.entries {
            if let Some(m) = e.date.get(..7) {
                if !self.is_income(&e.category_id) {
                    *charges.entry((m.to_string(), e.category_id.clone())).or_default() += 1;
                    *actuals.entry((m.to_string(), e.category_id.clone())).or_default() += e.amount;
                }
            }
        }
        let mut spendable = 0;
        let mut card_owed = 0;
        for a in &w.accounts {
            match a.subtype.as_str() {
                "checking" | "cash" if a.kind == Kind::Asset => spendable += self.balance(&a.id),
                "creditCard" if a.kind == Kind::Liability => card_owed -= self.balance(&a.id),
                _ => {}
            }
        }
        let history = self.history();
        let mut saved = BTreeMap::new();
        for bucket in w.buckets.iter().filter(|b| !b.planned_cost_id.is_empty()) {
            *saved.entry(bucket.planned_cost_id.clone()).or_insert(0) += bucket.allocated;
        }
        let mut report = budget::budget(&budget::Inputs {
            household: &w.household,
            targets: &w.targets,
            planned: &w.planned,
            saved: &saved,
            settings: &w.budget_settings,
            categories: &categories,
            actuals: &actuals,
            charges: &charges,
            history: &history,
            cash: spendable,
            card_owed,
            today: self.today,
            month,
        })
        .ok_or("choose a month")?;
        // The owner's own baseline figure for this month wins over paychecks.
        if let Some(own) = w.baselines.iter().find(|r| r.from_month == month) {
            report.notes.push("This month uses the baseline figure you entered, not the paychecks.".into());
            report.baseline = Some(own.amount);
            report.left_of_baseline = Some(own.amount - report.planned_total);
        }
        report.safe = cash.safe.clone();
        report.notes.retain(|n| !n.starts_with("Regular bills are not tracked"));
        if w.schedules.is_empty() {
            report.notes.push("No bills are scheduled: enter them under Money, Bills, so safe-to-spend includes them.".into());
        }
        Ok(report)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DebtRow {
    account_id: String,
    name: String,
    owed: i64,
    terms: Option<DebtTerms>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Backing {
    account: String,
    balance: i64,
    claimed: i64,
    deficit: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SupplementalShare {
    gross: i64,
    take_home: i64,
    tax: i64,
    monthly: i64,
    to_debt: i64,
    to_savings: i64,
    free: i64,
    retention_bp: i64,
}

/// One month of regular pay, line by line, so every screen gives one answer.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Monthly {
    take_home: i64,
    required: i64,
    bills: i64,
    everyday: i64,
    irregular: i64,
    tax: i64,
    /// Left from regular pay; negative when it does not cover the month.
    left: i64,
    extra_kept: i64,
    invest: i64,
    /// A spare amount the owner set, used instead of `left`.
    fixed: Option<i64>,
    /// Free to direct to debt and savings.
    free: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Plan {
    #[serde(skip)]
    costs: Vec<(String, String, i64)>,
    #[serde(skip)]
    set_aside_paid: Vec<(String, i64)>,
    debts: Vec<DebtRow>,
    total_debt: i64,
    tax_reserve: i64,
    feasibility: Feasibility,
    spending_known: bool,
    tax_funding_alone: i64,
    extra: i64,
    gap: i64,
    effective_share_bp: i64,
    minimums_only_interest: Option<i64>,
    /// Paying only what is required would never clear the debt.
    minimums_never_clear: bool,
    /// Where regular pay goes; absent until pay and spending are both known.
    monthly: Option<Monthly>,
    chosen: Outcome,
    strategies: Vec<Outcome>,
    shares: Vec<Outcome>,
    supplemental: Option<SupplementalShare>,
    backing: Vec<Backing>,
    notes: Vec<String>,
}

fn plan(c: &Ctx, budget: &Budget, cash: &Forecast) -> Plan {
    let w = c.w;
    let today = c.today;
    let settings = &w.plan_settings;
    let buckets = &w.buckets;
    let terms = &w.debt_terms;
    let schedules = &w.schedules;
    let household = &w.household;
    let mut notes = Vec::new();

    let debts: Vec<DebtRow> = w
        .accounts
        .iter()
        .filter(|a| a.kind == Kind::Liability && c.balance(&a.id) < 0)
        .map(|a| DebtRow {
            account_id: a.id.clone(),
            name: a.name.clone(),
            owed: -c.balance(&a.id),
            terms: terms.iter().find(|t| t.account_id == a.id).cloned(),
        })
        .collect();
    let planned_debts: Vec<Debt> = planned_debts(&debts);
    let unknown = debts.iter().any(|d| d.terms.is_none());
    if unknown {
        notes.push("Debts without terms are in the total but not in the payoff plan: enter their rate and payment. Their payments are not taken off, so spare money is overstated and no debt-free date is given.".into());
    }
    let income = budget.baseline.unwrap_or_else(|| {
        notes.push("Baseline take-home is unknown, so nothing is treated as spare: check Payroll.".into());
        0
    });
    let planned_year: i64 = w.planned.iter().filter(|p| p.yearly).map(|p| p.amount).sum();
    let other_payments: i64 = schedules
        .iter()
        .filter(|s| {
            s.kind == ScheduleKind::Bill
                || (s.kind == ScheduleKind::Payment
                    && !terms.iter().any(|t| t.account_id == s.liability_id))
        })
        .filter(|s| s.end_date.as_deref().and_then(Date::parse).is_none_or(|end| end >= today))
        .map(Schedule::monthly_amount)
        .sum();
    let everyday = cash
        .scenarios
        .iter()
        .find(|s| s.mode == "conservative")
        .map_or(0, |s| s.everyday_per_month);
    let spending = match w.budget_settings.ceiling {
        Some(ceiling) => {
            notes.push("Your spending ceiling is used as total monthly spending.".into());
            ceiling.max(other_payments)
        }
        None => everyday + other_payments + planned_year / 12,
    };
    let minimums: i64 = planned_debts.iter().map(|d| d.terms.minimum).sum();

    let projection = hfi_calc::projection::project(household, today.year().max(2027), today);
    let entered: i64 = household.tax_items.iter().map(|t| (t.amount - t.paid).max(0)).sum();
    let reserve = household.preferences.tax_reserve;
    let owed = projection.still_owed();
    let (costs, set_aside_paid) = costs_ahead(w, today, reserve, owed.map_or(0, |(b, _)| b));
    if entered > 0 {
        notes.push("Tax bills you entered are paid on their due dates, from the tax reserve first.".into());
    }
    let flows = monthly_flows(today, &costs);
    match owed {
        Some((_, true)) => notes.push("Tax funding rests on a provisional forecast: enter a paycheck for every job.".into()),
        None => notes.push("Tax cannot be forecast, so nothing is set aside for it: see the tax forecast.".into()),
        Some(_) => {}
    }
    let uncovered = owed.map_or(0, |(b, _)| (b - reserve - entered).max(0));
    let tax_year = today.year().max(2027);
    let (y, m, _) = today.parts();
    let months_to_filing = ((tax_year + 1 - y) * 12 + 4 - i64::from(m)).max(1);
    let tax_funding = (uncovered + months_to_filing - 1) / months_to_filing;
    let pay = supplemental_pay(household, today);
    let extra_tax = projection
        .supplemental
        .as_ref()
        .map_or(0, |s| (s.added_tax - s.withheld).max(0) / 12);
    let supplemental = (pay.take_home > 0).then(|| {
        let tax = extra_tax.min(pay.take_home);
        let monthly = pay.take_home - tax;
        let to_debt = monthly * settings.supplemental_debt_bp / 10_000;
        let to_savings = monthly * settings.supplemental_savings_bp / 10_000;
        SupplementalShare {
            gross: pay.gross,
            take_home: pay.take_home,
            tax,
            monthly,
            to_debt,
            to_savings,
            free: monthly - to_debt - to_savings,
            retention_bp: if pay.gross > 0 { monthly * 10_000 / pay.gross } else { 0 },
        }
    });
    let tax_funding_alone = (tax_funding - supplemental.as_ref().map_or(0, |s| s.tax)).max(0);
    let tax_funding = match &supplemental {
        Some(s) if settings.include_supplemental => (tax_funding - s.tax).max(0),
        _ => tax_funding,
    };
    let spendable: i64 = w
        .accounts
        .iter()
        .filter(|a| a.kind == Kind::Asset && matches!(a.subtype.as_str(), "checking" | "cash"))
        .map(|a| c.balance(&a.id))
        .sum();
    let floor = budget.safe.floor;
    let floor_gap = (floor - spendable).max(0);
    let mut feasibility = feasibility(income, spending, minimums, tax_funding, floor_gap);
    let spending_known = w.budget_settings.ceiling.is_some() || cash.everyday_known;
    if !spending_known {
        feasibility.surplus = 0;
        notes.push("Usual spending is not recorded, so nothing is treated as spare and no debt-free date is given: import transactions, or set budget targets.".into());
    }
    let added = supplemental
        .as_ref()
        .filter(|_| settings.include_supplemental)
        .map_or(0, |s| s.to_debt + s.to_savings);
    let base = settings.monthly_extra.unwrap_or(feasibility.surplus);
    let extra = base + added;
    let short = if settings.monthly_extra.is_some() {
        0
    } else {
        (spending + minimums + tax_funding - income).max(0)
    };
    if settings.monthly_extra.is_some_and(|e| e > feasibility.surplus) {
        notes.push("The monthly amount you set is more than your records show as spare.".into());
    }
    let invest = w.assumptions.monthly_invest;
    let irregular = if w.budget_settings.ceiling.is_some() { 0 } else { planned_year / 12 };
    let monthly = (budget.baseline.is_some() && spending_known).then(|| {
        let left = income - spending - minimums - tax_funding;
        let bills = other_payments.min(spending);
        Monthly {
            take_home: income,
            required: minimums,
            bills,
            everyday: spending - bills - irregular,
            irregular,
            tax: tax_funding,
            left,
            extra_kept: added,
            invest,
            fixed: settings.monthly_extra,
            free: settings.monthly_extra.unwrap_or(left) + added - invest,
        }
    });
    let share_with_supplemental = |share: i64| {
        if added == 0 {
            return share;
        }
        let to_savings = supplemental.as_ref().map_or(0, |s| s.to_savings);
        (base * share / 10_000 + to_savings) * 10_000 / extra.max(1)
    };
    let effective = share_with_supplemental(settings.savings_share_bp);
    let run = |strategy: Strategy, share: i64, rollover: bool| {
        let mut out = simulate(&Run {
            debts: &planned_debts,
            goals: buckets,
            // What is set to be invested is not also spent on debts or savings.
            extra: extra - short - invest,
            first_month_less: feasibility.floor_gap.min(extra),
            strategy,
            savings_share_bp: share_with_supplemental(share),
            quick_win_limit: settings.quick_win_limit,
            rollover,
            today,
            flows: &flows,
            opening: 0,
            draw_savings: false,
        });
        out.savings_share_bp = share;
        if unknown || (!spending_known && settings.monthly_extra.is_none()) {
            out.debt_free = None;
        }
        out
    };
    let required_only = run(settings.strategy, 0, false);
    // Never clearing means no total to compare with, however large the sum got.
    let never = !planned_debts.is_empty() && required_only.months.is_none();
    let baseline = (!never).then_some(required_only.interest);
    let against = |strategy, share| {
        let mut out = run(strategy, share, true);
        out.interest_saved = baseline.map(|b| b - out.interest);
        out
    };
    let mut chosen = against(settings.strategy, settings.savings_share_bp);
    let strategies: Vec<Outcome> = Strategy::ALL
        .iter()
        .map(|s| {
            let mut out = against(*s, settings.savings_share_bp);
            out.points.clear();
            out
        })
        .collect();
    let shares = [0, 2_500, 5_000, 7_500, 10_000]
        .iter()
        .map(|share| {
            let mut out = against(settings.strategy, *share);
            out.points.clear();
            out
        })
        .collect();
    chosen.points.truncate(121);

    let main = w.accounts.iter().find(|a| matches!(a.subtype.as_str(), "checking" | "cash"));
    let cs = &w.cash_settings;
    let mut backing: Vec<Backing> = Vec::new();
    let is_cash = |id: &str| {
        id.is_empty()
            || w.accounts.iter().any(|a| a.id == id && matches!(a.subtype.as_str(), "checking" | "cash"))
    };
    let cash_claims: i64 = buckets.iter().filter(|b| is_cash(&b.account_id)).map(|b| b.allocated).sum::<i64>()
        + if cs.tax_reserve_account.is_empty() { reserve } else { 0 };
    if cash_claims > 0 || main.is_some() {
        backing.push(Backing {
            account: "Checking and cash".into(),
            balance: spendable,
            claimed: cash_claims,
            deficit: (cash_claims - spendable).max(0),
        });
    }
    for a in &w.accounts {
        if a.kind != Kind::Asset || is_cash(&a.id) {
            continue;
        }
        let claimed: i64 = buckets.iter().filter(|b| b.account_id == a.id).map(|b| b.allocated).sum::<i64>()
            + if cs.tax_reserve_account == a.id { reserve } else { 0 };
        if claimed > 0 {
            backing.push(Backing {
                account: a.name.clone(),
                balance: c.balance(&a.id),
                claimed,
                deficit: (claimed - c.balance(&a.id)).max(0),
            });
        }
    }
    notes.push("Assumes no new borrowing, unchanged rates and payments, and spending as now. The tax reserve is never used for debts or savings.".into());

    Plan {
        total_debt: debts.iter().map(|d| d.owed).sum(),
        debts,
        tax_reserve: reserve,
        costs,
        set_aside_paid,
        feasibility,
        spending_known,
        tax_funding_alone,
        extra,
        gap: short,
        effective_share_bp: effective,
        minimums_only_interest: baseline,
        minimums_never_clear: never,
        monthly,
        chosen,
        strategies,
        shares,
        supplemental,
        backing,
        notes,
    }
}

/// One-off costs still ahead as (id, date, amount): planned costs and unpaid
/// tax bills. A tax reserve not needed for forecast tax beyond those bills pays
/// them first; that part is returned as (date, amount).
fn costs_ahead(w: &World, today: Date, reserve: i64, forecast: i64) -> (Vec<(String, String, i64)>, Vec<(String, i64)>) {
    let mut costs: Vec<(String, String, i64)> = w
        .planned
        .iter()
        .filter(|p| !p.yearly && Date::parse(&p.due_date).is_some_and(|d| d >= today))
        .map(|p| (p.id.clone(), p.due_date.clone(), p.amount))
        .collect();
    let mut bills: Vec<(&str, Date, i64)> = w
        .household
        .tax_items
        .iter()
        // An overdue bill is still to be paid: it falls due today.
        .filter_map(|t| Date::parse(&t.due_date).map(|d| (t.id.as_str(), Date(d.0.max(today.0)), t.amount - t.paid)))
        .filter(|b| b.2 > 0)
        .collect();
    bills.sort_by_key(|b| b.1.0);
    let entered: i64 = bills.iter().map(|b| b.2).sum();
    let mut spare_reserve = (reserve - (forecast - entered).max(0)).max(0);
    let mut set_aside = Vec::new();
    for (id, date, unpaid) in bills {
        let held = spare_reserve.min(unpaid);
        spare_reserve -= held;
        if held > 0 {
            set_aside.push((date.text(), held));
        }
        if unpaid > held {
            costs.push((id.to_string(), date.text(), unpaid - held));
        }
    }
    (costs, set_aside)
}

/// Those costs as a change to each projected month; this month falls in the first.
fn monthly_flows(today: Date, costs: &[(String, String, i64)]) -> Vec<i64> {
    let (y, m, _) = today.parts();
    let mut flows: Vec<i64> = Vec::new();
    for (_, date, amount) in costs {
        let Some(date) = Date::parse(date) else { continue };
        let (year, month, _) = date.parts();
        let n = ((year - y) * 12 + i64::from(month) - i64::from(m)).clamp(1, 600) as usize;
        flows.resize(flows.len().max(n), 0);
        flows[n - 1] -= amount;
    }
    flows
}

/// A card cleared each statement is spending, not revolving debt.
fn planned_debts(rows: &[DebtRow]) -> Vec<Debt> {
    rows.iter()
        .filter_map(|d| {
            d.terms.clone().filter(|t| !t.pay_in_full).map(|terms| Debt {
                name: d.name.clone(),
                owed: d.owed,
                terms,
                starts: 0,
            })
        })
        .collect()
}

#[derive(Serialize, Clone)]
struct Named {
    id: String,
    name: String,
}

fn wealth_records(c: &Ctx) -> wealth::Records {
    let w = c.w;
    let accounts = w
        .accounts
        .iter()
        .filter(|a| a.kind.is_balance_sheet())
        .map(|a| Ledger {
            id: a.id.clone(),
            name: a.name.clone(),
            liability: a.kind == Kind::Liability,
            subtype: a.subtype.clone(),
            postings: w
                .txns
                .iter()
                .filter(|t| !t.voided)
                .flat_map(|t| {
                    let opening = t.postings.iter().any(|q| q.account_id == "opening-balances");
                    t.postings
                        .iter()
                        .filter(|p| p.account_id == a.id)
                        .map(move |p| (t.date.clone(), p.amount, opening))
                })
                .collect(),
        })
        .collect();
    wealth::Records {
        accounts,
        assets: w.assets.clone(),
        valuations: w.valuations.clone(),
        flows: w.flows.clone(),
    }
}

/// The current trajectory, as the scenario engine reads it.
fn with_base<T>(
    c: &Ctx,
    budget: &Budget,
    plan: &Plan,
    report: &wealth::Report,
    run: impl FnOnce(&Base<'_>, Vec<Named>, Vec<Named>) -> T,
) -> T {
    let w = c.w;
    let today = c.today;
    let debts = planned_debts(&plan.debts);
    let since = Date(today.0 - 90).text();
    let mut category_spend = BTreeMap::new();
    let mut names = Vec::new();
    for cat in c.categories.iter().filter(|x| !x.income) {
        names.push(Named { id: cat.id.clone(), name: cat.name.clone() });
        let current = target_in(&w.targets, &cat.id, &c.month).map_or_else(
            || {
                c.entries
                    .iter()
                    .filter(|e| e.category_id == cat.id && e.date >= since)
                    .map(|e| e.amount)
                    .sum::<i64>()
                    / 3
            },
            |t| t.amount,
        );
        category_spend.insert(cat.id.clone(), current);
    }
    let mut monthly_items = BTreeMap::new();
    let mut replaceable = Vec::new();
    for cost in &w.planned {
        replaceable.push(Named { id: cost.id.clone(), name: format!("Planned cost: {}", cost.label) });
        if cost.yearly {
            monthly_items.insert(cost.id.clone(), cost.amount / 12);
        }
    }
    for s in w.schedules.iter().filter(|s| s.kind == ScheduleKind::Bill) {
        replaceable.push(Named { id: s.id.clone(), name: format!("Bill: {}", s.name) });
        monthly_items.insert(s.id.clone(), s.monthly_amount());
    }
    let unknown_debts: Vec<String> =
        plan.debts.iter().filter(|d| d.terms.is_none()).map(|d| d.name.clone()).collect();
    let settings = &w.plan_settings;
    let opening = plan
        .backing
        .iter()
        .find(|b| b.account == "Checking and cash")
        .map_or(0, |b| b.balance - b.claimed - budget.safe.floor - w.budget_settings.other_reserved)
        .max(0);
    // Savings accounts count too, less what goals and the reserve hold in them.
    let saved: i64 = w
        .accounts
        .iter()
        .filter(|a| a.kind == Kind::Asset && a.subtype == "savings")
        .map(|a| {
            let held = report.lines.iter().find(|l| l.id == a.id && l.group != "debt").map_or(0, |l| l.value);
            let claimed: i64 = w.buckets.iter().filter(|b| b.account_id == a.id).map(|b| b.allocated).sum::<i64>()
                + if w.cash_settings.tax_reserve_account == a.id { plan.tax_reserve } else { 0 };
            (held - claimed).max(0)
        })
        .sum();
    let base = Base {
        invested: invested_now(report),
        assumptions: w.assumptions,
        net_worth: report.totals.net,
        household: &w.household,
        today,
        debts: &debts,
        unknown_debts: &unknown_debts,
        goals: &w.buckets,
        extra: plan.extra - plan.gap,
        strategy: settings.strategy,
        savings_share_bp: plan.effective_share_bp,
        quick_win_limit: settings.quick_win_limit,
        opening: opening + saved,
        baseline: budget.baseline.unwrap_or(0),
        spending: plan.feasibility.spending,
        minimums: plan.feasibility.minimums,
        tax_alone: plan.tax_funding_alone,
        goal_need: plan
            .chosen
            .goals
            .iter()
            .filter(|g| g.allocated < g.target)
            .filter_map(|g| g.required_per_month)
            .sum(),
        supplemental_share_bp: if settings.include_supplemental {
            settings.supplemental_debt_bp + settings.supplemental_savings_bp
        } else {
            0
        },
        category_spend: &category_spend,
        one_off: &plan.costs,
        set_aside_paid: &plan.set_aside_paid,
        monthly_items: &monthly_items,
    };
    run(&base, replaceable, names)
}

fn strategy_name(s: Strategy) -> &'static str {
    match s {
        Strategy::Avalanche => "Highest rate first",
        Strategy::Snowball => "Smallest balance first",
        Strategy::CashFlow => "Free up payments first",
        Strategy::Hybrid => "Small balances, then highest rate",
    }
}

/// Gives every job without a paystub a take-home figure, so its pay reaches the
/// budget and the cash forecast. The owner's own figure wins over an estimate.
pub fn expect_pay(w: &mut World) {
    let Some(today) = Date::parse(&w.today) else { return };
    let Some(pack) = hfi_calc::rules::pack_for(today.year().max(2027)) else { return };
    let found: Vec<Option<i64>> = w
        .household
        .jobs
        .iter()
        .map(|job| {
            let paystub = w.household.paychecks.iter().any(|p| p.job_id == job.id && p.kind == PayKind::Regular);
            if paystub || job.take_home_per_pay.is_some_and(|n| n > 0) {
                None
            } else {
                hfi_calc::estimate::take_home(&w.household, job, &pack, today)
            }
        })
        .collect();
    for (job, estimate) in w.household.jobs.iter_mut().zip(found) {
        job.take_home_estimated = estimate.is_some();
        if estimate.is_some() {
            job.take_home_per_pay = estimate;
        } else {
            job.take_home_per_pay = job.take_home_per_pay.filter(|n| *n > 0);
        }
    }
    // The same for pay after each dated change.
    let mut after = Vec::new();
    for (j, job) in w.household.jobs.iter().enumerate() {
        for (k, change) in job.changes.iter().enumerate() {
            if change.take_home_per_pay.is_some_and(|n| n > 0) {
                continue;
            }
            let mut house = w.household.clone();
            let terms = &mut house.jobs[j];
            terms.gross_per_pay = change.gross_per_pay;
            terms.traditional_bp = change.traditional_bp;
            terms.roth_bp = change.roth_bp;
            after.push((j, k, hfi_calc::estimate::take_home(&house, &house.jobs[j], &pack, today)));
        }
    }
    for (j, k, net) in after {
        let change = &mut w.household.jobs[j].changes[k];
        change.take_home_per_pay = net;
        change.take_home_estimated = net.is_some();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExpectedPay {
    date: String,
    job_id: String,
    employer: String,
    gross: i64,
    take_home: i64,
    /// "estimate" from gross pay, "yours" as typed on the job, or "paystub".
    source: &'static str,
}

/// The coming pay dates of each job that no paycheck has been entered for yet.
fn expected_pay(household: &Household, today: Date) -> Vec<ExpectedPay> {
    let mut out = Vec::new();
    for job in &household.jobs {
        let latest = household
            .paychecks
            .iter()
            .filter(|p| p.job_id == job.id && p.kind == PayKind::Regular)
            .max_by(|a, b| a.pay_date.cmp(&b.pay_date));
        for day in pay_dates(job, today, Date(today.0 + 92)) {
            let date = day.text();
            if household.paychecks.iter().any(|p| p.job_id == job.id && p.pay_date == date) {
                continue;
            }
            let Some(net) = household.take_home_on(job, day) else { continue };
            let changed = job.change_on(day).filter(|c| latest.is_none_or(|p| p.pay_date < c.from));
            let source = match changed {
                Some(c) if c.take_home_estimated => "estimate",
                Some(_) => "yours",
                None if latest.is_some() => "paystub",
                None if job.take_home_estimated => "estimate",
                None => "yours",
            };
            out.push(ExpectedPay {
                date,
                job_id: job.id.clone(),
                employer: job.employer.clone(),
                gross: job.gross_on(day),
                take_home: net,
                source,
            });
        }
    }
    out.sort_by(|a, b| (&a.date, &a.employer).cmp(&(&b.date, &b.employer)));
    out
}

pub fn analyze(w: &World) -> Result<Value, String> {
    let c = Ctx::new(w)?;
    let today = c.today;
    let household = &w.household;
    let cash = c.cash_forecast();
    let this_month = today.text()[..7].to_string();
    let budget_now = c.budget(&this_month, &cash)?;
    let budget_view = c.budget(&c.month, &cash)?;
    let plan = plan(&c, &budget_now, &cash);
    let year = today.year().max(2027);
    let limits = hfi_calc::limits::report(household, year, today);
    let projection = hfi_calc::projection::project(household, year, today);
    let tax_reserve = hfi_calc::tax::tax_report(household, today);
    let state = hfi_calc::rules::pack_for(year).map(|p| hfi_calc::state::state_report(household, &p, today));

    // Spending, recurring charges and longer-range insight.
    let spend = spending::report(&c.entries, &c.categories, &c.month).ok_or("choose a month")?;
    let expenses: Vec<Entry> = c.entries.iter().filter(|e| !c.is_income(&e.category_id)).cloned().collect();
    let recurring = spending::recurring(&expenses, today);
    let spending_ids: BTreeSet<&str> =
        c.categories.iter().filter(|x| !x.income).map(|x| x.id.as_str()).collect();
    let in_force = |month: &str| -> BTreeMap<String, i64> {
        spending_ids
            .iter()
            .filter_map(|id| target_in(&w.targets, id, month).map(|t| (id.to_string(), t.amount)))
            .collect()
    };
    let recorded = c.history();
    let past: BTreeMap<String, insights::Past> = expenses
        .iter()
        .filter_map(|e| e.date.get(..7))
        .collect::<BTreeSet<&str>>()
        .into_iter()
        .map(|m| (m.to_string(), insights::Past { targets: in_force(m), baseline: baseline_in(&recorded, m) }))
        .collect();
    let insight = insights::analyze(&insights::Inputs {
        entries: &expenses,
        categories: &c.categories,
        targets: &in_force(&this_month),
        past: &past,
        today,
    });

    let records = wealth_records(&c);
    let report = wealth::report(&records, today);
    let per_month = retirement_per_month(household, today);
    let projection_wealth = wealth::project(invested_now(&report), &w.assumptions, per_month);

    let (results, replaceable, names, out_look) =
        with_base(&c, &budget_now, &plan, &report, |base, replaceable, names| {
            let results = compare(base, &w.scenarios);
            let out: Option<Outlook> =
                (budget_now.baseline.is_some() && plan.spending_known).then(|| outlook(base));
            (results, replaceable, names, out)
        });

    let facts = facts(&c, &budget_now, &cash, &plan, &limits, &projection, &insight, &report, out_look);
    let mut advice = guidance(&facts, &w.guidance);
    if facts.data_gaps.iter().any(|g| g == UNKNOWN_TERMS) {
        for d in advice.dimensions.iter_mut().filter(|d| d.id == "debt") {
            d.status = "unknown";
            for fact in d.inputs.iter_mut().filter(|f| f.label == "Projected debt-free") {
                fact.value = "unknown: terms are missing".into();
            }
        }
    }
    advice.set_aside(&w.alerts, today);

    let balances: BTreeMap<&str, i64> =
        w.accounts.iter().map(|a| (a.id.as_str(), c.balance(&a.id))).collect();
    Ok(json!({
        "balances": balances,
        "budget": budget_view,
        "cash": cash,
        "plan": plan,
        "limits": limits,
        "tax": projection,
        "taxReserve": tax_reserve,
        "state": state,
        "spending": spend,
        "recurring": recurring,
        "insights": insight,
        "wealth": report,
        "wealthProjection": projection_wealth,
        "retirementPerMonth": per_month,
        "scenarios": { "results": results, "replaceable": replaceable, "categories": names },
        "guidance": advice,
        "dataGaps": facts.data_gaps,
        "expectedPay": expected_pay(household, today),
        "monthlyBills": w.schedules.iter()
            .filter(|s| s.kind != ScheduleKind::Income)
            .filter(|s| s.end_date.as_deref().and_then(Date::parse).is_none_or(|end| end >= today))
            .map(Schedule::monthly_amount)
            .sum::<i64>(),
    }))
}

#[allow(clippy::too_many_arguments)]
fn facts(
    c: &Ctx,
    budget: &Budget,
    cash: &Forecast,
    plan: &Plan,
    limits: &hfi_calc::Report,
    projection: &hfi_calc::projection::Projection,
    insight: &insights::Insights,
    wealth: &wealth::Report,
    outlook: Option<Outlook>,
) -> Facts {
    let w = c.w;
    let today = c.today;
    let household = &w.household;
    let careful = cash.scenarios.iter().find(|s| s.mode == "conservative");
    let (y, m, _) = today.parts();

    let cutoff = Date(today.0 - 365).text();
    let (mut count, mut owed) = (0i64, 0i64);
    for a in w.accounts.iter().filter(|a| a.kind == Kind::Liability) {
        let old: Vec<i64> = w
            .txns
            .iter()
            .filter(|t| !t.voided && t.date <= cutoff)
            .flat_map(|t| &t.postings)
            .filter(|p| p.account_id == a.id)
            .map(|p| p.amount)
            .collect();
        count += old.len() as i64;
        owed += (-old.iter().sum::<i64>()).max(0);
    }

    let months: Vec<String> = (1..=3)
        .map(|back| {
            let index = y * 12 + i64::from(m) - 1 - back;
            format!("{:04}-{:02}", index / 12, index % 12 + 1)
        })
        .collect();
    let mut recent = (0, 0);
    let mut seen = false;
    for e in &c.entries {
        if !months.iter().any(|month| e.date.starts_with(month)) {
            continue;
        }
        seen = true;
        if c.is_income(&e.category_id) {
            recent.0 += e.amount;
        } else {
            recent.1 += e.amount;
        }
    }

    let end_year = if m <= 9 { y } else { y + 1 };
    let end = Date::new(end_year, 12, 31).unwrap_or(today);
    let months_to_end = (end_year * 12 + 12) - (y * 12 + i64::from(m));
    let interest = plan
        .chosen
        .points
        .iter()
        .take_while(|p| p.month <= months_to_end)
        .last()
        .map_or(0, |p| p.interest);
    let one_off = w
        .planned
        .iter()
        .filter(|p| !p.yearly && Date::parse(&p.due_date).is_some_and(|d| d >= today && d <= end))
        .map(|p| p.amount)
        .sum();
    let reserve = household.preferences.tax_reserve;
    let tax_items: i64 = household.tax_items.iter().map(|t| (t.amount - t.paid).max(0)).sum();

    let mut data_gaps = Vec::new();
    if budget.baseline.is_none() {
        data_gaps.push("Baseline take-home is unknown".to_string());
    }
    if !plan.spending_known {
        data_gaps.push("Usual spending is not recorded".into());
    }
    if w.schedules.is_empty() {
        data_gaps.push("No bills are scheduled".into());
    }
    if plan.debts.iter().any(|d| d.terms.is_none()) {
        data_gaps.push(UNKNOWN_TERMS.into());
    }
    if wealth.lines.iter().any(|l| l.stale) {
        data_gaps.push("Some asset or investment values are over three months old".into());
    }
    if let Some(reason) = projection.withheld_because.first() {
        data_gaps.push(format!("Tax is not fully forecast: {reason}"));
    }

    let mut strategies = vec![(strategy_name(plan.chosen.strategy).to_string(), plan.chosen.interest)];
    strategies.extend(
        plan.strategies
            .iter()
            .filter(|s| s.strategy != plan.chosen.strategy)
            .map(|s| (strategy_name(s.strategy).to_string(), s.interest)),
    );
    let name = |who: &str, what: &str| {
        if who.is_empty() {
            what.to_string()
        } else {
            format!("{who}: {what}")
        }
    };
    Facts {
        baseline: budget.baseline,
        spending: plan.feasibility.spending,
        spending_known: plan.spending_known,
        tax_known: projection.still_owed().is_some(),
        terms_known: plan.debts.iter().all(|d| d.terms.is_some()),
        minimums: plan.feasibility.minimums,
        tax_funding: plan.feasibility.tax_funding,
        tax_funding_alone: plan.tax_funding_alone,
        shortfall: plan.feasibility.shortfall,
        binding: plan.feasibility.binding.iter().map(|b| b.to_string()).collect(),
        surplus: plan.extra.max(0),
        liquid: w
            .accounts
            .iter()
            .filter(|a| a.kind == Kind::Asset && matches!(a.subtype.as_str(), "checking" | "cash" | "savings"))
            .map(|a| c.balance(&a.id))
            .sum(),
        safe_to_spend: cash.safe.amount,
        safe_until: cash.safe.until.clone(),
        floor: cash.safe.floor,
        below_zero: careful.and_then(|s| s.below_zero.clone()),
        below_floor: careful.and_then(|s| s.below_floor.clone()),
        lowest: careful.map_or(0, |s| s.lowest.balance),
        forecast_until: careful.and_then(|s| s.points.last()).map(|p| p.date.clone()).unwrap_or_default(),
        overdue: cash
            .events
            .iter()
            .filter(|e| e.overdue && e.amount < 0)
            .map(|e| (e.label.clone(), -e.amount))
            .collect(),
        deficits: plan.backing.iter().filter(|b| b.deficit > 0).map(|b| (b.account.clone(), b.deficit)).collect(),
        tax_balance: projection.balance,
        tax_reserve: reserve,
        tax_items_unpaid: tax_items,
        safe_harbor_shortfall: projection.safe_harbor.as_ref().and_then(|h| h.shortfall),
        tax_withheld_because: projection.withheld_because.clone(),
        estimated_rules: projection
            .provenance
            .iter()
            .filter(|p| p.status != "verified")
            .map(|p| p.item.clone())
            .collect(),
        limits_over: limits
            .limits
            .iter()
            .filter(|l| matches!(l.status, Status::Over | Status::Exceeded))
            .map(|l| (name(&l.who, &l.name), l.excess))
            .collect(),
        limits_near: limits.limits.iter().filter(|l| l.status == Status::Near).map(|l| name(&l.who, &l.name)).collect(),
        limits_checked: limits.limits.iter().filter(|l| l.limit.is_some()).count(),
        missed_match: limits.matches.iter().map(|row| (row.employer.clone(), row.missed)).collect(),
        goals: plan
            .chosen
            .goals
            .iter()
            .map(|g| Goal {
                name: g.name.clone(),
                allocated: g.allocated,
                target: g.target,
                required_per_month: g.required_per_month,
                on_course: g.on_course,
            })
            .collect(),
        debt_now: plan.total_debt,
        debt_year_ago: (count > 0).then_some(owed),
        debt_free: plan.chosen.debt_free.clone(),
        missed_deadlines: plan.chosen.missed_deadlines.clone(),
        strategy_interest: strategies,
        recent: seen.then_some(recent),
        history_months: insight.months,
        supplemental: plan.supplemental.as_ref().map(|s| (s.gross, s.monthly, s.tax)),
        supplemental_counted: w.plan_settings.include_supplemental,
        opportunities: insight
            .opportunities
            .iter()
            .filter(|o| o.ask.is_none())
            .map(|o| (o.title.clone(), o.monthly, o.how.clone()))
            .collect(),
        net_worth: wealth.totals.net,
        wealth: (wealth.totals.liquid, wealth.totals.retirement, wealth.totals.property, wealth.totals.debts),
        concentrated: wealth.concentrated.iter().map(|x| (x.name.clone(), x.share_bp, x.value)).collect(),
        year_end: end.text(),
        months_to_year_end: months_to_end,
        interest_to_year_end: interest,
        one_off_costs: one_off,
        tax_uncovered: projection.still_owed().map_or(0, |(b, _)| (b - reserve - tax_items).max(0)),
        data_gaps,
        accounts_known: w.accounts.iter().any(|a| a.kind.is_balance_sheet()),
        month_now: y * 12 + i64::from(m) - 1,
        payments: plan
            .debts
            .iter()
            .filter_map(|d| d.terms.as_ref().filter(|t| !t.pay_in_full).map(|t| (d, t)))
            .map(|(d, t)| {
                let ends = plan.chosen.payoffs.iter().find(|p| p.name == d.name);
                (t.minimum, ends.and_then(|p| p.months))
            })
            .collect(),
        goal_saving: plan
            .chosen
            .goals
            .iter()
            .filter(|g| g.allocated < g.target)
            .filter_map(|g| g.required_per_month.map(|need| (g, need)))
            .map(|(g, need)| {
                let until = w
                    .buckets
                    .iter()
                    .find(|b| b.name == g.name)
                    .and_then(|b| Date::parse(&b.target_date))
                    .map(|date| {
                        let (ty, tm, _) = date.parts();
                        (ty * 12 + i64::from(tm) - y * 12 - i64::from(m)).max(1)
                    });
                (need, until)
            })
            .collect(),
        outlook,
    }
}

pub fn retirement(w: &World) -> Result<Value, String> {
    let c = Ctx::new(w)?;
    let lines = wealth::report(&wealth_records(&c), c.today).lines;
    let balances: HashMap<String, i64> = w
        .accounts
        .iter()
        .filter(|a| a.kind == Kind::Asset)
        .map(|a| (a.id.clone(), lines.iter().find(|l| l.id == a.id).map_or(0, |l| l.value)))
        .collect();
    let analysis = hfi_calc::retirement::analyze(&w.household, &w.retirement, &balances, c.today)
        .map_err(|e| e.to_string())?;
    Ok(json!(analysis))
}
