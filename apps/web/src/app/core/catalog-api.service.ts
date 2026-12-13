import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, ReplaySubject, share, tap } from 'rxjs';

import { API_URL } from './api-url.js';

export interface CatalogCategory {
  id: string;
  name: string;
  description: string | null;
}

export interface CatalogZone {
  id: string;
  name: string;
  city: string;
}

export interface AdminCategory extends CatalogCategory {
  is_active: boolean;
}

export interface AdminZone extends CatalogZone {
  is_active: boolean;
}

export interface CreateCategoryInput {
  name: string;
  description?: string | null;
}

export interface UpdateCategoryInput {
  name?: string;
  description?: string | null;
}

export interface CreateZoneInput {
  name: string;
  city?: string;
}

export interface UpdateZoneInput {
  name?: string;
  city?: string;
}

@Injectable({ providedIn: 'root' })
export class CatalogApiService {
  private readonly http = inject(HttpClient);
  private categories$?: Observable<CatalogCategory[]>;
  private zones$?: Observable<CatalogZone[]>;

  getCategories(): Observable<CatalogCategory[]> {
    this.categories$ ??= this.http
      .get<CatalogCategory[]>(`${API_URL}/catalog/categories`)
      .pipe(
        share({
          connector: () => new ReplaySubject<CatalogCategory[]>(1),
          resetOnComplete: true,
          resetOnError: true,
          resetOnRefCountZero: true,
        }),
      );

    return this.categories$;
  }

  getZones(): Observable<CatalogZone[]> {
    this.zones$ ??= this.http
      .get<CatalogZone[]>(`${API_URL}/catalog/zones`)
      .pipe(
        share({
          connector: () => new ReplaySubject<CatalogZone[]>(1),
          resetOnComplete: true,
          resetOnError: true,
          resetOnRefCountZero: true,
        }),
      );

    return this.zones$;
  }

  getAdminCategories(token: string): Observable<AdminCategory[]> {
    return this.http.get<AdminCategory[]>(
      `${API_URL}/catalog/admin/categories`,
      this.authOptions(token),
    );
  }

  getAdminZones(token: string): Observable<AdminZone[]> {
    return this.http.get<AdminZone[]>(
      `${API_URL}/catalog/admin/zones`,
      this.authOptions(token),
    );
  }

  createCategory(
    input: CreateCategoryInput,
    token: string,
  ): Observable<AdminCategory> {
    return this.http
      .post<AdminCategory>(
        `${API_URL}/catalog/admin/categories`,
        input,
        this.authOptions(token),
      )
      .pipe(tap(() => this.invalidatePublicCatalog()));
  }

  updateCategory(
    id: string,
    input: UpdateCategoryInput,
    token: string,
  ): Observable<AdminCategory> {
    return this.http
      .patch<AdminCategory>(
        `${API_URL}/catalog/admin/categories/${id}`,
        input,
        this.authOptions(token),
      )
      .pipe(tap(() => this.invalidatePublicCatalog()));
  }

  createZone(
    input: CreateZoneInput,
    token: string,
  ): Observable<AdminZone> {
    return this.http
      .post<AdminZone>(
        `${API_URL}/catalog/admin/zones`,
        input,
        this.authOptions(token),
      )
      .pipe(tap(() => this.invalidatePublicCatalog()));
  }

  updateZone(
    id: string,
    input: UpdateZoneInput,
    token: string,
  ): Observable<AdminZone> {
    return this.http
      .patch<AdminZone>(
        `${API_URL}/catalog/admin/zones/${id}`,
        input,
        this.authOptions(token),
      )
      .pipe(tap(() => this.invalidatePublicCatalog()));
  }

  private authOptions(token: string) {
    return {
      headers: new HttpHeaders({
        Authorization: `Bearer ${token}`,
      }),
    };
  }

  private invalidatePublicCatalog(): void {
    this.categories$ = undefined;
    this.zones$ = undefined;
  }
}
