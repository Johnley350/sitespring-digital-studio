#!/usr/bin/env python3
"""Tiny stand-in for Supabase's REST gateway, for END-TO-END TESTS ONLY (scratch PostgreSQL, never production).
It exposes the three PUBLIC booking functions exactly like PostgREST does (/rest/v1/rpc/<name>), runs each call as the real
`anon` database role inside a transaction, and sets request.headers like the Supabase gateway does (client IP). So the real
widget talks to the real SQL functions, row level security and throttles. Values are bound with psql variables (never string-built).
Usage: PGHOST=... PGPORT=... PGUSER=postgres rpc_proxy.py <database> <port>"""
import http.server, json, re, subprocess, sys, socketserver
DB, PORT = sys.argv[1], int(sys.argv[2])
ALLOW = {'bk_public_catalog': 'one', 'bk_available_slots': 'set', 'bk_request_appointment': 'one'}
def call(fn, args, ip):
    names = list(args.keys()); sets = ['-v', 'hdr=' + json.dumps({'cf-connecting-ip': ip})]; parts = []
    for i, k in enumerate(names):
        if not re.fullmatch(r'p_[a-z_]+', k): raise ValueError('bad argument')
        v = args[k]
        if v is None: parts.append(f'{k} => null')
        elif isinstance(v, bool): parts.append(f'{k} => {"true" if v else "false"}')
        else: sets += ['-v', f'a{i}={v}']; parts.append(f"{k} => :'a{i}'")
    call_sql = f"public.{fn}({', '.join(parts)})"
    q = f"select coalesce(jsonb_agg(x), '[]'::jsonb)::text from {call_sql} x;" if ALLOW[fn] == 'set' else f"select coalesce(to_jsonb({call_sql}), 'null'::jsonb)::text;"
    sql = f"begin; set local role anon; select set_config('request.headers', :'hdr', true) \\g /dev/null\n{q}\ncommit;\n"
    p = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB] + sets, input=sql, capture_output=True, text=True, timeout=30)
    if p.returncode != 0:
        m = re.search(r'ERROR:\s+(.*)', p.stderr); msg = (m.group(1) if m else p.stderr).strip().splitlines()[0]
        return 400, {'code': 'P0001', 'message': msg}
    return 200, json.loads(p.stdout.strip().splitlines()[-1])
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def cors(self):
        self.send_header('access-control-allow-origin', '*'); self.send_header('access-control-allow-private-network', 'true'); self.send_header('access-control-allow-headers', '*'); self.send_header('access-control-allow-methods', 'POST, OPTIONS')
    def do_OPTIONS(self): self.send_response(204); self.cors(); self.end_headers()
    def do_POST(self):
        m = re.fullmatch(r'/rest/v1/rpc/(\w+)', self.path)
        def out(code, body):
            b = json.dumps(body).encode(); self.send_response(code); self.cors(); self.send_header('content-type', 'application/json'); self.send_header('content-length', str(len(b))); self.end_headers(); self.wfile.write(b)
        if not m or m.group(1) not in ALLOW: return out(404, {'code': 'PGRST202', 'message': 'function not exposed'})
        try: args = json.loads(self.rfile.read(int(self.headers.get('content-length', 0))) or b'{}')
        except Exception: return out(400, {'message': 'bad json'})
        ip = self.headers.get('x-test-ip') or self.client_address[0]
        try: code, body = call(m.group(1), args, ip)
        except Exception as e: code, body = 400, {'message': str(e)}
        out(code, body)
class S(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True; allow_reuse_address = True
S(('127.0.0.1', PORT), H).serve_forever()
