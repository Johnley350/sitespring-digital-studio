-- Additive: reject inquiries whose name, email or service is only whitespace. The table is empty, so no existing row is affected.
alter table public.service_requests
  add constraint service_requests_not_blank_chk
  check (char_length(btrim(full_name)) >= 1 and char_length(btrim(service_type)) >= 1 and char_length(btrim(email)) >= 5);