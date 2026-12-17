import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { SupabaseService } from '../database/supabase.service.js';

const TIME_ZONE = 'America/La_Paz';
const PAGE_SIZE = 100;
const MAX_BUDGET_AMOUNT = 9_999_999_999.99;

interface BudgetRow {
  client_id: string;
  amount: number | string;
  created_at: string;
  updated_at: string;
}

interface ServiceRow {
  id: string;
}

interface PaidIntentRow {
  id: string;
  amount: number | string;
}

interface ExpenseSummary {
  cents: string;
  paidPaymentCount: number;
  start: Date;
  end: Date;
}

@Injectable()
export class BudgetService {
  constructor(private readonly supabase: SupabaseService) {}

  async getMonthlySummary(clientId: string) {
    const [budgetResult, expenses] = await Promise.all([
      this.supabase.admin
        .from('client_monthly_budgets')
        .select('client_id, amount, created_at, updated_at')
        .eq('client_id', clientId)
        .maybeSingle(),
      this.getCurrentMonthExpenses(clientId),
    ]);

    if (budgetResult.error) {
      this.fail('No se pudo consultar el presupuesto mensual.');
    }

    return this.buildSummary(
      (budgetResult.data as BudgetRow | null) ?? null,
      expenses,
    );
  }

  async upsertMonthlyBudget(clientId: string, body: unknown) {
    const amount = parseBudgetAmount(body);

    const { data, error } = await this.supabase.admin
      .from('client_monthly_budgets')
      .upsert(
        {
          client_id: clientId,
          amount,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'client_id' },
      )
      .select('client_id, amount, created_at, updated_at')
      .single();

    if (error || !data) {
      this.fail('No se pudo guardar el presupuesto mensual.');
    }

    // La respuesta del PUT incluye el presupuesto actualizado y el resumen.
    const expenses = await this.getCurrentMonthExpenses(clientId);

    return this.buildSummary(data as BudgetRow, expenses);
  }

  private async getCurrentMonthExpenses(
    clientId: string,
  ): Promise<ExpenseSummary> {
    const { start, end } = getCurrentMonthRange();
    let totalCents = '0';
    let paidPaymentCount = 0;
    let lastServiceId: string | null = null;

    while (true) {
      let servicesQuery = this.supabase.admin
        .from('services')
        .select('id')
        .eq('client_id', clientId)
        .order('id', { ascending: true })
        .limit(PAGE_SIZE);

      if (lastServiceId) {
        servicesQuery = servicesQuery.gt('id', lastServiceId);
      }

      const { data: services, error: servicesError } =
        await servicesQuery;

      if (servicesError) {
        this.fail('No se pudieron consultar los servicios del cliente.');
      }

      const serviceRows = (services ?? []) as ServiceRow[];

      if (serviceRows.length === 0) {
        break;
      }

      const serviceIds = serviceRows.map((service) => service.id);
      lastServiceId = serviceRows[serviceRows.length - 1].id;

      let lastPaymentId: string | null = null;

      while (true) {
        let paymentsQuery = this.supabase.admin
          .from('service_payment_intents')
          .select('id, amount')
          .in('service_id', serviceIds)
          .eq('status', 'paid')
          .gte('paid_at', start.toISOString())
          .lt('paid_at', end.toISOString())
          .order('id', { ascending: true })
          .limit(PAGE_SIZE);

        if (lastPaymentId) {
          paymentsQuery = paymentsQuery.gt('id', lastPaymentId);
        }

        const { data: payments, error: paymentsError } =
          await paymentsQuery;

        if (paymentsError) {
          this.fail('No se pudieron consultar los pagos pagados del mes.');
        }

        const paymentRows = (payments ?? []) as PaidIntentRow[];

        if (paymentRows.length === 0) {
          break;
        }

        for (const payment of paymentRows) {
          totalCents = addIntegerStrings(
            totalCents,
            decimalToCents(payment.amount),
          );
        }

        paidPaymentCount += paymentRows.length;
        lastPaymentId = paymentRows[paymentRows.length - 1].id;
      }
    }

    return { cents: totalCents, paidPaymentCount, start, end };
  }

  private buildSummary(
    budget: BudgetRow | null,
    expenses: ExpenseSummary,
  ) {
    const budgetCents = budget
      ? decimalToCents(budget.amount)
      : null;

    const remaining =
      budgetCents === null
        ? null
        : subtractIntegerStrings(budgetCents, expenses.cents);

    return {
      budget: budget
        ? {
            amount: formatCents(budgetCents!),
            createdAt: budget.created_at,
            updatedAt: budget.updated_at,
          }
        : null,
      expenses: {
        amount: formatCents(expenses.cents),
        paidPaymentCount: expenses.paidPaymentCount,
      },
      remaining: remaining === null ? null : formatCents(remaining),
      exceeded:
        budgetCents !== null &&
        compareIntegerStrings(expenses.cents, budgetCents) > 0,
      period: {
        start: expenses.start.toISOString(),
        end: expenses.end.toISOString(),
        timeZone: TIME_ZONE,
      },
    };
  }

  private fail(message: string): never {
    throw new InternalServerErrorException(message);
  }
}

function parseBudgetAmount(body: unknown): number {
  if (
    typeof body !== 'object' ||
    body === null ||
    !('amount' in body)
  ) {
    throw new BadRequestException(
      'El cuerpo debe incluir el importe del presupuesto.',
    );
  }

  const amount = (body as { amount: unknown }).amount;

  if (
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > MAX_BUDGET_AMOUNT ||
    !/^\d+(?:\.\d{1,2})?$/.test(String(amount))
  ) {
    throw new BadRequestException(
      'El presupuesto debe ser positivo y tener como máximo dos decimales.',
    );
  }

  return amount;
}

function decimalToCents(value: number | string): string {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));

  if (!match) {
    throw new InternalServerErrorException(
      'Se recibió un importe monetario inválido desde la base de datos.',
    );
  }

  const whole = match[1];
  const fraction = (match[2] ?? '').padEnd(2, '0');

  return normalizeIntegerString(`${whole}${fraction}`);
}

function addIntegerStrings(left: string, right: string): string {
  let leftIndex = left.length - 1;
  let rightIndex = right.length - 1;
  let carry = 0;
  let result = '';

  while (leftIndex >= 0 || rightIndex >= 0 || carry > 0) {
    const leftDigit =
      leftIndex >= 0 ? Number(left[leftIndex]) : 0;
    const rightDigit =
      rightIndex >= 0 ? Number(right[rightIndex]) : 0;
    const sum = leftDigit + rightDigit + carry;

    result = String(sum % 10) + result;
    carry = Math.floor(sum / 10);
    leftIndex -= 1;
    rightIndex -= 1;
  }

  return normalizeIntegerString(result);
}

function compareIntegerStrings(left: string, right: string): number {
  const normalizedLeft = normalizeIntegerString(left);
  const normalizedRight = normalizeIntegerString(right);

  if (normalizedLeft.length !== normalizedRight.length) {
    return normalizedLeft.length > normalizedRight.length ? 1 : -1;
  }

  if (normalizedLeft === normalizedRight) {
    return 0;
  }

  return normalizedLeft > normalizedRight ? 1 : -1;
}

function subtractIntegerStrings(left: string, right: string): string {
  const comparison = compareIntegerStrings(left, right);

  if (comparison === 0) {
    return '0';
  }

  const larger = comparison > 0 ? left : right;
  const smaller = comparison > 0 ? right : left;

  let largerIndex = larger.length - 1;
  let smallerIndex = smaller.length - 1;
  let borrow = 0;
  let result = '';

  while (largerIndex >= 0) {
    let digit =
      Number(larger[largerIndex]) -
      borrow -
      (smallerIndex >= 0 ? Number(smaller[smallerIndex]) : 0);

    if (digit < 0) {
      digit += 10;
      borrow = 1;
    } else {
      borrow = 0;
    }

    result = String(digit) + result;
    largerIndex -= 1;
    smallerIndex -= 1;
  }

  const difference = normalizeIntegerString(result);

  return comparison > 0 ? difference : `-${difference}`;
}

function formatCents(cents: string): string {
  const negative = cents.startsWith('-');
  const absolute = normalizeIntegerString(
    negative ? cents.slice(1) : cents,
  );
  const padded = absolute.padStart(3, '0');

  return `${negative ? '-' : ''}${padded.slice(0, -2)}.${padded.slice(-2)}`;
}

function normalizeIntegerString(value: string): string {
  return value.replace(/^0+(?=\d)/, '');
}

function getCurrentMonthRange(): { start: Date; end: Date } {
  const { year, month } = getDatePartsInTimeZone(new Date());
  const start = localMidnightToUtc(year, month, 1);
  const end =
    month === 12
      ? localMidnightToUtc(year + 1, 1, 1)
      : localMidnightToUtc(year, month + 1, 1);

  return { start, end };
}

function getDatePartsInTimeZone(date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);

  const values = new Map(parts.map((part) => [part.type, part.value]));

  return {
    year: Number(values.get('year')),
    month: Number(values.get('month')),
  };
}

function localMidnightToUtc(
  year: number,
  month: number,
  day: number,
): Date {
  const targetLocalAsUtc = Date.UTC(year, month - 1, day);
  let candidate = targetLocalAsUtc;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(candidate));

    const values = new Map(parts.map((part) => [part.type, part.value]));

    const representedAsUtc = Date.UTC(
      Number(values.get('year')),
      Number(values.get('month')) - 1,
      Number(values.get('day')),
      Number(values.get('hour')),
      Number(values.get('minute')),
      Number(values.get('second')),
    );

    candidate += targetLocalAsUtc - representedAsUtc;
  }

  return new Date(candidate);
}