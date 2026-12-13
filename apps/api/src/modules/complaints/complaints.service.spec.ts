import { BadRequestException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateComplaintDto } from './complaints.dto.js';
import { ComplaintsService } from './complaints.service.js';

const COMPLAINT_ID = '5973e5ad-9b51-4e54-bdf6-40cfa4108a9c';
const ADMIN_ID = 'b201812e-6532-4fa7-98e2-75db48703e40';

describe('ComplaintsService.updateForAdmin', () => {
  it('requires a resolution before resolving or closing a complaint', async () => {
    const { service, query } = createService();

    await expect(service.updateForAdmin(COMPLAINT_ID, ADMIN_ID, {
      status: 'resolved',
    } as UpdateComplaintDto)).rejects.toBeInstanceOf(BadRequestException);

    expect(query.update).not.toHaveBeenCalled();
  });

  it('persists the status, resolution, admin assignment, and update time', async () => {
    const complaint = { id: COMPLAINT_ID, status: 'resolved', resolution: 'Se coordinó una reparación.' };
    const { service, query, from } = createService({ data: complaint });

    await expect(service.updateForAdmin(COMPLAINT_ID, ADMIN_ID, {
      status: 'resolved',
      resolution: ' Se coordinó una reparación. ',
    })).resolves.toEqual(complaint);

    expect(from).toHaveBeenCalledWith('complaints');
    expect(query.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'resolved',
      resolution: 'Se coordinó una reparación.',
      assigned_to: ADMIN_ID,
      updated_at: expect.any(String),
    }));
  });

  it('returns not found when the complaint id does not exist', async () => {
    const { service } = createService({ data: null });

    await expect(service.updateForAdmin(COMPLAINT_ID, ADMIN_ID, {
      status: 'in_review',
    })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('converts database failures into an API error', async () => {
    const { service } = createService({ error: new Error('database unavailable') });

    await expect(service.updateForAdmin(COMPLAINT_ID, ADMIN_ID, {
      status: 'in_review',
    })).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});

function createService(options: { data?: unknown; error?: Error } = {}) {
  const query = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: options.data === undefined ? { id: COMPLAINT_ID } : options.data,
      error: options.error ?? null,
    }),
  };
  const from = vi.fn().mockReturnValue(query);
  const service = new ComplaintsService({ admin: { from } } as never);

  return { service, query, from };
}
