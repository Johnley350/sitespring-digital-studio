// SHIM, approximating the untyped supabase-js client: every query resolves to { data: any, error }. The real client's types are NOT checked here.
type Res = { data: any; error: { message: string; code?: string } | null };
interface Q extends PromiseLike<Res> {
  select(columns?: string): Q;
  eq(column: string, value: unknown): Q;
  update(values: Record<string, unknown>): Q;
  maybeSingle(): Promise<Res>;
}
interface Client {
  from(table: string): Q & { insert(values: Record<string, unknown>): Promise<Res> };
  rpc(name: string, args: Record<string, unknown>): Promise<Res>;
  auth: { getUser(jwt: string): Promise<{ data: { user: { id: string; app_metadata: Record<string, unknown> } | null }; error: { message: string } | null }> };
}
declare module "npm:@supabase/supabase-js@2.45.4" {
  export function createClient(url: string, key: string, options?: unknown): Client;
}
