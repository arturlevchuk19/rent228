-- Retain the legacy columns for compatibility with existing report and copy RPCs.
update public.work_items set is_subcontract = false where is_subcontract;
update public.budget_items set subcontract_override = null where subcontract_override is not null;
