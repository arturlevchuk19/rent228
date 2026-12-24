CREATE OR REPLACE FUNCTION public.employee_claim_installation_parts()
RETURNS TABLE(name text, sort_order integer, rate_kind text)
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  VALUES ('Сборы', 0, 'loading'),
    ('Склад/Загрузка(монтаж)', 1, 'loading'), ('Разгрузка(монтаж)', 2, 'loading'),
    ('Монтаж', 3, 'installation'), ('Демонтаж', 4, 'installation'),
    ('Загрузка(демонтаж)', 5, 'loading'), ('Разгрузка/склад(демонтаж)', 6, 'loading');
$$;
