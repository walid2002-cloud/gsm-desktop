-- Accès lecture aux vues « safe » pour le personnel (secrétaire incluse)
GRANT SELECT ON public.teachers_directory TO authenticated;
GRANT SELECT ON public.subscription_subjects_public TO authenticated;
GRANT SELECT ON public.teacher_subjects_public TO authenticated;
