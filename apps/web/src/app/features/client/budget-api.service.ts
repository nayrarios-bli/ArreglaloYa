import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, throwError } from 'rxjs';
import { API_URL } from '../../core/api-url';
import { AuthService } from '../../core/auth.service';

export interface MonthlyBudgetSummary {
  budget: {
    amount: string;
    createdAt: string;
    updatedAt: string;
  } | null;
  expenses: {
    amount: string;
    paidPaymentCount: number;
  };
  remaining: string | null;
  exceeded: boolean;
  period: {
    start: string;
    end: string;
    timeZone: string;
  };
}

@Injectable({ providedIn: 'root' })
export class BudgetApiService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly endpoint = `${API_URL}/payments/budget/me`;

  getMyBudget(): Observable<MonthlyBudgetSummary> {
    const token = this.auth.getAccessToken();

    if (!token) {
      return throwError(
        () => new Error('No hay una sesión activa. Inicia sesión nuevamente.'),
      );
    }

    return this.http.get<MonthlyBudgetSummary>(this.endpoint, {
      headers: this.authorization(token),
    });
  }

  upsertMyBudget(amount: number): Observable<MonthlyBudgetSummary> {
    const token = this.auth.getAccessToken();

    if (!token) {
      return throwError(
        () => new Error('No hay una sesión activa. Inicia sesión nuevamente.'),
      );
    }

    return this.http.put<MonthlyBudgetSummary>(
      this.endpoint,
      { amount },
      { headers: this.authorization(token) },
    );
  }

  private authorization(accessToken: string): HttpHeaders {
    return new HttpHeaders({
      Authorization: `Bearer ${accessToken}`,
    });
  }
}