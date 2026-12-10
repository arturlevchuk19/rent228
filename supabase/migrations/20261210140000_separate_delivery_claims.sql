BEGIN;

-- Keep one claim of each type per employee and event. Existing claims with
-- both work and trip lines remain in the regular claim group.
ALTER TABLE public.employee_claims
  DROP CONSTRAINT employee_claims_personnel_id_event_id_key;

CREATE UNIQUE INDEX employee_claims_event_delivery_kind_uidx
  ON public.employee_claims (
    personnel_id,
    event_id,
    (lines @> '[{"kind":"trip"}]'::jsonb
      AND NOT lines @> '[{"kind":"time"}]'::jsonb
      AND NOT lines @> '[{"kind":"warehouse"}]'::jsonb
      AND NOT lines @> '[{"kind":"expense"}]'::jsonb
      AND NOT lines @> '[{"kind":"allowance"}]'::jsonb)
  )
  WHERE event_id IS NOT NULL;

COMMIT;
