-- Primaire et Communication : une seule classe, deux matières.
-- Réexécutable. Ne touche pas aux paiements, aux reçus, ni aux identifiants d'élèves.
-- Le contrôle « matière liée au niveau » reste en place : les deux matières sont rattachées à la classe.

DO $$
DECLARE
  v_level INT;
  v_old INT;
  v_prim INT;
  v_comm INT;
  v_old_name TEXT;
BEGIN
  SELECT id INTO v_prim
  FROM public.subjects
  WHERE lower(name) IN ('prim', 'primaire') OR lower(name) LIKE 'prim%'
  ORDER BY id
  LIMIT 1;

  SELECT id INTO v_comm
  FROM public.subjects
  WHERE lower(name) LIKE '%communication%'
  ORDER BY id
  LIMIT 1;

  IF v_prim IS NULL OR v_comm IS NULL THEN
    RAISE EXCEPTION 'Matières Primaire et Communication introuvables';
  END IF;

  SELECT id INTO v_level
  FROM public.levels
  WHERE name ILIKE '%primaire%' AND name ILIKE '%communication%'
  ORDER BY CASE WHEN is_active = 1 THEN 0 ELSE 1 END, id
  LIMIT 1;

  IF v_level IS NULL THEN
    SELECT id INTO v_level
    FROM public.levels
    WHERE is_active = 1 AND (cycle = 'primaire' OR name ILIKE 'primaire')
    ORDER BY id
    LIMIT 1;
  END IF;

  IF v_level IS NULL THEN
    RAISE EXCEPTION 'Classe Primaire introuvable';
  END IF;

  UPDATE public.levels
  SET name = 'Primaire et Communication',
      cycle = 'primaire',
      is_active = 1
  WHERE id = v_level;

  PERFORM setval(
    pg_get_serial_sequence('public.level_subjects', 'id'),
    GREATEST((SELECT COALESCE(MAX(id), 1) FROM public.level_subjects), 1)
  );
  PERFORM setval(
    pg_get_serial_sequence('public.teacher_subjects', 'id'),
    GREATEST((SELECT COALESCE(MAX(id), 1) FROM public.teacher_subjects), 1)
  );

  INSERT INTO public.level_subjects (level_id, subject_id)
  VALUES (v_level, v_prim), (v_level, v_comm)
  ON CONFLICT (level_id, subject_id) DO NOTHING;

  FOR v_old, v_old_name IN
    SELECT l.id, l.name
    FROM public.levels l
    WHERE l.id <> v_level
      AND (
        l.name ILIKE '%communication%'
        OR l.id IN (SELECT ls.level_id FROM public.level_subjects ls WHERE ls.subject_id = v_comm)
      )
  LOOP
    INSERT INTO public.teacher_subjects (
      teacher_id, level_id, subject_id, percentage_override, remuneration_mode,
      fixed_amount_per_student, valid_from, valid_to, notes
    )
    SELECT
      ts.teacher_id, v_level, ts.subject_id, ts.percentage_override, ts.remuneration_mode,
      ts.fixed_amount_per_student, ts.valid_from, ts.valid_to, ts.notes
    FROM public.teacher_subjects ts
    WHERE ts.level_id = v_old
    ON CONFLICT (teacher_id, level_id, subject_id) DO NOTHING;

    UPDATE public.students
    SET level_id = v_level,
        cycle = 'primaire'
    WHERE level_id = v_old;

    UPDATE public.subscriptions
    SET level_id = v_level
    WHERE level_id = v_old;

    UPDATE public.student_subject_history h
    SET level_id = v_level
    WHERE h.level_id = v_old
      AND NOT EXISTS (
        SELECT 1
        FROM public.student_subject_history x
        WHERE x.student_id = h.student_id
          AND x.subject_id = h.subject_id
          AND x.level_id = v_level
      );

    DELETE FROM public.student_subject_history h
    WHERE h.level_id = v_old
      AND EXISTS (
        SELECT 1
        FROM public.student_subject_history x
        WHERE x.student_id = h.student_id
          AND x.subject_id = h.subject_id
          AND x.level_id = v_level
      );

    UPDATE public.absences a
    SET level_id = v_level
    WHERE a.level_id = v_old
      AND NOT EXISTS (
        SELECT 1
        FROM public.absences x
        WHERE x.absence_date = a.absence_date
          AND x.level_id = v_level
          AND x.subject_id = a.subject_id
          AND x.student_id = a.student_id
      );

    DELETE FROM public.absences a
    WHERE a.level_id = v_old
      AND EXISTS (
        SELECT 1
        FROM public.absences x
        WHERE x.absence_date = a.absence_date
          AND x.level_id = v_level
          AND x.subject_id = a.subject_id
          AND x.student_id = a.student_id
      );

    UPDATE public.levels
    SET is_active = 0,
        name = CASE
          WHEN v_old_name ILIKE '%fusionné%' THEN v_old_name
          ELSE v_old_name || ' (fusionné)'
        END
    WHERE id = v_old;
  END LOOP;
END $$;
