BEGIN;

UPDATE public.equipment_classifications
SET category = CASE category
  WHEN 'Свет' THEN 'Световое оборудование'
  WHEN 'Звук' THEN 'Звуковое оборудование'
  WHEN 'Сцена' THEN 'Сценическое оборудование'
  WHEN 'Видео' THEN 'Видеооборудование'
END
WHERE category IN ('Свет', 'Звук', 'Сцена', 'Видео');

UPDATE public.equipment_items
SET category = CASE category
  WHEN 'Свет' THEN 'Световое оборудование'
  WHEN 'Звук' THEN 'Звуковое оборудование'
  WHEN 'Сцена' THEN 'Сценическое оборудование'
  WHEN 'Видео' THEN 'Видеооборудование'
END
WHERE category IN ('Свет', 'Звук', 'Сцена', 'Видео');

COMMIT;
