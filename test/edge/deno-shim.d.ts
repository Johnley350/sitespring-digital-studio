// SHIM (not Deno): the minimal Deno surface that index.ts calls. Its real types are NOT checked here.
declare namespace Deno {
  namespace env {
    function get(key: string): string | undefined;
    function toObject(): Record<string, string>;
  }
  function serve(handler: (req: Request) => Response | Promise<Response>): unknown;
}
