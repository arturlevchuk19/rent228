UPDATE public.app_roles
SET permissions = permissions || jsonb_build_object(
  'users', greatest(1, (permissions->>'users')::integer),
  'staff', greatest(1, (permissions->>'staff')::integer)
), updated_at = now()
WHERE key = 'clerk'
  AND (coalesce((permissions->>'users')::integer, 0) = 0
    OR coalesce((permissions->>'staff')::integer, 0) = 0);
