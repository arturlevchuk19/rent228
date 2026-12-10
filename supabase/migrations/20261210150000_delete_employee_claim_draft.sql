BEGIN;

CREATE FUNCTION public.employee_claim_delete_draft(p_id uuid, p_revision integer)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  draft public.employee_claims%ROWTYPE;
BEGIN
  IF NOT public.employee_claim_active() THEN
    RAISE EXCEPTION 'Нет доступа' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO draft
  FROM public.employee_claims
  WHERE id = p_id AND user_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Заявка недоступна' USING ERRCODE = '42501';
  END IF;
  IF draft.revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'Заявка уже изменена. Обновите список.';
  END IF;
  IF draft.state <> 'draft' THEN
    RAISE EXCEPTION 'Удалить можно только черновик';
  END IF;

  DELETE FROM public.employee_claim_history WHERE claim_id = draft.id;
  DELETE FROM public.employee_claims WHERE id = draft.id;
END;
$$;

REVOKE ALL ON FUNCTION public.employee_claim_delete_draft(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.employee_claim_delete_draft(uuid, integer) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
