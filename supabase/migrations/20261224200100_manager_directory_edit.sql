UPDATE public.app_roles
SET permissions = permissions || jsonb_build_object(
  'users', greatest(2, (permissions->>'users')::integer),
  'staff', greatest(2, (permissions->>'staff')::integer)
), updated_at = now()
WHERE key = 'clerk'
  AND (coalesce((permissions->>'users')::integer, 0) < 2
    OR coalesce((permissions->>'staff')::integer, 0) < 2);
