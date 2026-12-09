import {
  ChangeDetectorRef,
  Component,
  DestroyRef,
  OnInit,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule, NgForm } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize, forkJoin, timeout } from 'rxjs';

import { AuthService } from '../../../../core/auth.service';
import {
  AdminCategory,
  AdminZone,
  CatalogApiService,
} from '../../../../core/catalog-api.service';

type CatalogTab = 'categories' | 'zones';

@Component({
  selector: 'app-admin-catalog',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './catalog.html',
  styleUrls: ['./catalog.css', '../../admin-panels.css'],
})
export class AdminCatalog implements OnInit {
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly authService = inject(AuthService);
  private readonly catalogApi = inject(CatalogApiService);
  private readonly router = inject(Router);

  tab: CatalogTab = 'categories';
  categories: AdminCategory[] = [];
  zones: AdminZone[] = [];

  categoryDraft = { name: '', description: '' };
  zoneDraft = { name: '', city: '' };

  editingCategoryId: string | null = null;
  editingZoneId: string | null = null;

  loading = false;
  submitting = false;
  errorMessage = '';
  successMessage = '';

  ngOnInit(): void {
    this.loadCatalog();
  }

  selectTab(tab: CatalogTab): void {
    this.tab = tab;
    this.errorMessage = '';
    this.successMessage = '';
  }

  loadCatalog(): void {
    if (this.loading) return;

    const token = this.authService.getAccessToken();
    if (!token) {
      void this.router.navigate(['/login']);
      return;
    }

    this.loading = true;
    this.errorMessage = '';

    forkJoin({
      categories: this.catalogApi.getAdminCategories(token),
      zones: this.catalogApi.getAdminZones(token),
    })
      .pipe(
        timeout(12000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.loading = false;
          this.changeDetector.markForCheck();
        }),
      )
      .subscribe({
        next: ({ categories, zones }) => {
          this.categories = categories;
          this.zones = zones;
        },
        error: (error) => {
          this.errorMessage = this.apiMessage(error);
        },
      });
  }

  editCategory(category: AdminCategory, form: NgForm): void {
    this.editingCategoryId = category.id;
    this.categoryDraft = {
      name: category.name,
      description: category.description ?? '',
    };
    form.resetForm(this.categoryDraft);
  }

  cancelCategoryEdit(form: NgForm): void {
    this.editingCategoryId = null;
    this.categoryDraft = { name: '', description: '' };
    form.resetForm(this.categoryDraft);
  }

  saveCategory(form: NgForm): void {
    if (this.submitting || form.invalid) return;

    const token = this.authService.getAccessToken();
    if (!token) {
      void this.router.navigate(['/login']);
      return;
    }

    const name = this.categoryDraft.name.trim();
    if (!name) {
      this.errorMessage = 'Ingresa un nombre de categoría.';
      return;
    }

    const input = {
      name,
      description:
        this.categoryDraft.description === ''
          ? null
          : this.categoryDraft.description,
    };

    const request = this.editingCategoryId
      ? this.catalogApi.updateCategory(
          this.editingCategoryId,
          input,
          token,
        )
      : this.catalogApi.createCategory(input, token);

    this.submit(request, form, () => {
      this.successMessage = this.editingCategoryId
        ? 'Categoría actualizada.'
        : 'Categoría creada.';
      this.cancelCategoryEdit(form);
    });
  }

  editZone(zone: AdminZone, form: NgForm): void {
    this.editingZoneId = zone.id;
    this.zoneDraft = { name: zone.name, city: zone.city };
    form.resetForm(this.zoneDraft);
  }

  cancelZoneEdit(form: NgForm): void {
    this.editingZoneId = null;
    this.zoneDraft = { name: '', city: '' };
    form.resetForm(this.zoneDraft);
  }

  saveZone(form: NgForm): void {
    if (this.submitting || form.invalid) return;

    const token = this.authService.getAccessToken();
    if (!token) {
      void this.router.navigate(['/login']);
      return;
    }

    const name = this.zoneDraft.name.trim();
    const city = this.zoneDraft.city.trim();

    if (!name) {
      this.errorMessage = 'Ingresa un nombre de zona.';
      return;
    }

    // Al editar, city siempre debe tener valor; nunca se omite silenciosamente.
    if (this.editingZoneId && !city) {
      this.errorMessage = 'La ciudad no puede quedar vacía al editar una zona.';
      return;
    }

    const input = this.editingZoneId
      ? { name, city }
      : { name, ...(city ? { city } : {}) };

    const request = this.editingZoneId
      ? this.catalogApi.updateZone(this.editingZoneId, input, token)
      : this.catalogApi.createZone(input, token);

    this.submit(request, form, () => {
      this.successMessage = this.editingZoneId
        ? 'Zona actualizada.'
        : 'Zona creada.';
      this.cancelZoneEdit(form);
    });
  }

  private submit(
    request: import('rxjs').Observable<unknown>,
    form: NgForm,
    onSuccess: () => void,
  ): void {
    this.submitting = true;
    this.errorMessage = '';
    this.successMessage = '';

    request
      .pipe(
        timeout(12000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.submitting = false;
          this.changeDetector.markForCheck();
        }),
      )
      .subscribe({
        next: () => {
          onSuccess();
          this.loadCatalog();
        },
        error: (error) => {
          this.errorMessage = this.apiMessage(error);
        },
      });
  }

  private apiMessage(error: any): string {
    if (error?.status === 409) {
      return 'Ya existe una categoría o zona con ese nombre.';
    }
    if (error?.status === 401) {
      return 'La sesión expiró. Inicia sesión nuevamente.';
    }
    if (error?.status === 403) {
      return 'No tienes permiso para administrar el catálogo.';
    }

    const message = error?.error?.message;
    return Array.isArray(message)
      ? message.join(' ')
      : message || 'No se pudo cargar o guardar el catálogo.';
  }
}