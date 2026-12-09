CREATE OR REPLACE FUNCTION public.employee_claim_fixed_rates(p_event uuid) RETURNS TABLE(name text,amount numeric,budget_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 WITH units AS (
 SELECT b.id budget_id,btrim(coalesce(w.name,i.name)) name,
 coalesce(nullif((b.settings->>'budget_exchange_rate')::numeric,0),nullif(i.exchange_rate,0),3) exchange,
 i.price * CASE WHEN b.settings->>'budget_totals_mode'='combined_only'
 THEN 1+greatest(0,coalesce((b.settings->>'budget_days')::numeric,1)-1)*coalesce(i.multi_day_rate_override,0) ELSE 1 END price
 FROM public.event_budgets b JOIN public.budget_items i ON i.budget_id=b.id
 LEFT JOIN public.work_items w ON w.id=i.work_item_id
 WHERE b.event_id=p_event AND b.is_primary AND i.item_type='work' AND i.quantity>0
 ), converted AS (
 SELECT name,budget_id,ceil(price*exchange) amount FROM units
 ) SELECT name,min(amount),budget_id FROM converted GROUP BY name,budget_id HAVING count(DISTINCT amount)=1;
$$;
