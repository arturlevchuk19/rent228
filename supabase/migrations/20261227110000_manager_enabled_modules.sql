-- Keep disabled modules and any unrecognized permission keys unchanged.
UPDATE public.app_roles AS r
SET permissions = r.permissions || (
  SELECT jsonb_object_agg(k, 3) FROM jsonb_each_text(r.permissions) p(k,v)
  WHERE v IN ('1','2','3') AND k IN (
    'calendar','events','budgets','specifications','equipment','contacts',
    'templates','staff','dashboard','logistics','users'
  )
), updated_at = now()
WHERE r.key = 'clerk' AND EXISTS (
  SELECT FROM jsonb_each_text(r.permissions) p(k,v)
  WHERE v IN ('1','2') AND k IN ('calendar','events','budgets','specifications',
    'equipment','contacts','templates','staff','dashboard','logistics','users')
);
