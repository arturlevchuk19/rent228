CREATE FUNCTION public.accounting_my_accruals() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH assignments AS (
    SELECT public.accounting_my_work() AS rows
  ), event_ids AS (
    SELECT (a.row->>'event_id')::uuid AS id
    FROM assignments CROSS JOIN LATERAL jsonb_array_elements(assignments.rows) a(row)
    UNION
    SELECT c.event_id FROM public.employee_claims c
    WHERE c.user_id = auth.uid() AND public.employee_claim_active()
      AND c.event_id IS NOT NULL AND c.state IN ('approved', 'paid')
  ), layouts AS (
    SELECT e.id, jsonb_build_object(
      'order', e.project_details->'people_work_order',
      'customWorks', CASE WHEN jsonb_typeof(e.project_details->'people_works') = 'array'
        THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.item->>'id', 'name', w.item->>'name') ORDER BY w.position), '[]'::jsonb)
              FROM jsonb_array_elements(e.project_details->'people_works') WITH ORDINALITY w(item,position)
              WHERE w.item->>'id' <> '' AND w.item->>'name' <> '')
        ELSE '[]'::jsonb END,
      'references', (SELECT coalesce(jsonb_agg(jsonb_build_object('work_id', p.work_id, 'work_name', p.work_name) ORDER BY p.position), '[]'::jsonb)
        FROM (
          SELECT entry.item->>'work_id' AS work_id, entry.item->>'work_name' AS work_name, min(entry.position) AS position
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e.project_details->'people') = 'array'
            THEN e.project_details->'people' ELSE '[]'::jsonb END) WITH ORDINALITY entry(item,position)
          GROUP BY 1, 2
        ) p),
      'budgetWorks', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', coalesce(i.work_item_id, i.id), 'name', btrim(coalesce(nullif(w.name, ''), nullif(i.name, ''), 'Работа'))
        ) ORDER BY i.sort_order, i.created_at), '[]'::jsonb)
        FROM public.budget_items i LEFT JOIN public.work_items w ON w.id = i.work_item_id
        WHERE i.event_id = e.id AND i.item_type = 'work'
          AND (i.budget_id = budget.id OR (i.budget_id IS NULL AND budget.is_primary)))
    ) AS layout
    FROM event_ids JOIN public.events e USING (id)
    LEFT JOIN LATERAL (
      SELECT b.id, b.is_primary FROM public.event_budgets b WHERE b.event_id = e.id
      ORDER BY (b.id::text = e.project_details->>'people_budget_id') DESC NULLS LAST,
        b.is_primary DESC, b.sort_order, b.created_at, b.id
      LIMIT 1
    ) budget ON true
  )
  SELECT jsonb_build_object('assignments', assignments.rows,
    'layouts', (SELECT coalesce(jsonb_object_agg(id, layout), '{}'::jsonb) FROM layouts))
  FROM assignments;
$$;

REVOKE ALL ON FUNCTION public.accounting_my_accruals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_my_accruals() TO authenticated;
NOTIFY pgrst, 'reload schema';
