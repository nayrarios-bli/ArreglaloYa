import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../../core/api-url.js';
export type OfferPricing =
  | { estimatedAmount: number; hourlyEstimate?: never }
  | { hourlyEstimate: { hourlyRate: number; estimatedHours: number; materialCost?: number }; estimatedAmount?: never };

type OfferDraft = OfferPricing & { requiresVisit: boolean; message: string };

export interface CreatedOffer {
  id: string;
  request_id: string;
  worker_id: string;
  estimated_amount: number;
  requires_visit: boolean;
  message: string | null;
  status: string;
  created_at: string;
}

export interface RequestOffer {
  id: string;
  request_id: string;
  worker_id: string;
  estimated_amount: number | null;
  labor_amount?: number | null;
  material_amount?: number | null;
  requires_visit: boolean;
  message: string | null;
  status: string;
  created_at: string;
}

export interface PublicWorkerProfile {
  id: string;
  fullName: string;
  bio: string | null;
  specialties: { id: string; name: string }[];
  serviceZones: { id: string; name: string; city: string }[];
}

export interface SelectedOffer {
  offer_id: string;
  service_id: string;
  final_amount: number | null;
  requires_visit: boolean;
}

@Injectable({ providedIn: 'root' })
export class OffersApiService {
  private readonly http = inject(HttpClient);

  createOffer(
    requestId: string,
    accessToken: string,
    offer: OfferDraft,
  ): Observable<CreatedOffer> {
    const headers = new HttpHeaders({
      Authorization: `Bearer ${accessToken}`,
    });

    const { message, ...details } = offer;
    const body = { ...details, ...(message.trim() ? { message: message.trim() } : {}) };

    return this.http.post<CreatedOffer>(
      `${API_URL}/requests/${encodeURIComponent(requestId)}/offers`,
      body,
      { headers },
    );
  }
  getOffersForRequest(
  requestId: string,
  accessToken: string,
): Observable<RequestOffer[]> {
  const headers = new HttpHeaders({
    Authorization: `Bearer ${accessToken}`,
  });

  return this.http.get<RequestOffer[]>(
    `${API_URL}/requests/${encodeURIComponent(requestId)}/offers`,
    { headers },
  );
}

cancelRequest(
  requestId: string,
  accessToken: string,
): Observable<void> {
  const headers = new HttpHeaders({
    Authorization: `Bearer ${accessToken}`,
  });

  return this.http.patch<void>(
    `${API_URL}/requests/${encodeURIComponent(requestId)}/cancel`,
    {},
    { headers },
  );
}

selectOffer(
  requestId: string,
  offerId: string,
  accessToken: string,
): Observable<SelectedOffer> {
  const headers = new HttpHeaders({
    Authorization: `Bearer ${accessToken}`,
  });

  return this.http.post<SelectedOffer>(
    `${API_URL}/requests/${encodeURIComponent(requestId)}/offers/${encodeURIComponent(offerId)}/select`,
    {},
    { headers },
  );
}

getWorkerProfileForOffer(
  requestId: string,
  offerId: string,
  accessToken: string,
): Observable<PublicWorkerProfile> {
  const headers = new HttpHeaders({
    Authorization: `Bearer ${accessToken}`,
  });

  return this.http.get<PublicWorkerProfile>(
    `${API_URL}/requests/${encodeURIComponent(requestId)}/offers/${encodeURIComponent(offerId)}/worker-profile`,
    { headers },
  );
}
}
