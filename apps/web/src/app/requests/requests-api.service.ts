import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../core/api-url.js';

export interface CreateRequestPayload {
  categoryId: string;
  zoneId: string;
  title: string;
  description: string;
  availableFrom?: string;
  availableUntil?: string;
  expectedAttachmentCount: number;
}

export interface CreatedRequest {
  id: string;
  title: string;
  description: string;
  category_id: string;
  zone_id: string;
  status: string;
}

export interface ClientRequestSummary {
   id: string;
  title: string;
  description: string;
  category_id: string;
  zone_id: string;
  status: string;
  created_at: string;
  expires_at: string;
  available_from: string | null;
  available_until: string | null;
  expected_attachment_count: number;
  uploadedPositions: number[];
}

export interface UploadedRequestAttachment {
  id: string;
  storage_path: string;
  uploaded_at: string;
  signedUrl: string;
  signedUrlExpiresInSeconds: number;
}

@Injectable({ providedIn: 'root' })
export class RequestsApiService {
  private readonly http = inject(HttpClient);

  estimateBudget(
    payload: { hourlyRate: number; estimatedHours: number },
    accessToken: string,
  ): Observable<{ estimatedAmount: number }> {
    return this.http.post<{ estimatedAmount: number }>(`${API_URL}/requests/budget-estimate`, payload, {
      headers: new HttpHeaders({ Authorization: `Bearer ${accessToken}` }),
    });
  }

  getMyRequests(accessToken: string): Observable<ClientRequestSummary[]> {
    return this.http.get<ClientRequestSummary[]>(`${API_URL}/requests/mine`, {
      headers: new HttpHeaders({ Authorization: `Bearer ${accessToken}` }),
    });
  }

  getClientZone(accessToken: string): Observable<{ homeZoneId: string | null }> {
    return this.http.get<{ homeZoneId: string | null }>(
      `${API_URL}/requests/profile-zone`,
      { headers: new HttpHeaders({ Authorization: `Bearer ${accessToken}` }) },
    );
  }

  createRequest(
    payload: CreateRequestPayload,
    accessToken: string,
  ): Observable<CreatedRequest> {
    return this.http.post<CreatedRequest>(`${API_URL}/requests`, payload, {
      headers: new HttpHeaders({ Authorization: `Bearer ${accessToken}` }),
    });
  }

  uploadAttachment(
  requestId: string,
  position: number,
  file: File,
  accessToken: string,
): Observable<UploadedRequestAttachment> {
  const formData = new FormData();
  formData.append('file', file, file.name);

  return this.http.post<UploadedRequestAttachment>(
    `${API_URL}/requests/${requestId}/attachments?position=${position}`,
    formData,
    { headers: new HttpHeaders({ Authorization: `Bearer ${accessToken}` }) },
  );
}
}
