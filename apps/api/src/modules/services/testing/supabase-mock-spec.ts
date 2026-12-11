// Ayudante solo para pruebas: el nombre termina en "spec.ts" para que el build de Nest lo excluya.
import { vi } from 'vitest';

type Result = { data: unknown; error: unknown };

// Simula el cliente de Supabase para las pruebas unitarias.
// Cada tabla tiene una cola de respuestas: la primera consulta a la tabla
// recibe la primera respuesta, la segunda consulta la segunda, y así.
export function createSupabaseMock(
  responses: Record<string, Result[]> = {},
  rpcResult: Result = { data: null, error: null },
) {
  const queues = new Map(
    Object.entries(responses).map(([table, list]) => [table, [...list]]),
  );

  const from = vi.fn((table: string) => {
    const next = (): Promise<Result> =>
      Promise.resolve(queues.get(table)?.shift() ?? { data: null, error: null });

    const query: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'in', 'lt', 'gt', 'order', 'limit', 'update']) {
      query[method] = () => query;
    }
    query['single'] = next;
    query['maybeSingle'] = next;
    query['then'] = (resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) =>
      next().then(resolve, reject);
    return query;
  });

  const rpc = vi.fn(() => Promise.resolve(rpcResult));

  return { admin: { from, rpc }, from, rpc };
}
