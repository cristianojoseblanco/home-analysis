-- =====================================================================
-- 007 · "Cheguei em casa" nos deslocamentos
-- Depende do 002.
--
-- Acrescenta a opção chegou_casa ao tipo de deslocamento.
-- Como aplicar: SQL Editor → New query → colar → Run.
-- =====================================================================

alter type public.tipo_deslocamento add value if not exists 'chegou_casa';
