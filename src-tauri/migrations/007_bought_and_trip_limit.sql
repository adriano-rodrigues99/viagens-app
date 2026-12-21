-- comprado: quando, quanto pagou no total e, na hospedagem, a opção que segue vigiada (option_key)
ALTER TABLE monitors ADD COLUMN bought_at TEXT;
ALTER TABLE monitors ADD COLUMN paid_total INTEGER;
ALTER TABLE monitors ADD COLUMN bought_option TEXT;
-- aviso pelo total da viagem; total_alerted = último total avisado (NULL = acima do limite)
ALTER TABLE trips ADD COLUMN limit_total INTEGER;
ALTER TABLE trips ADD COLUMN total_alerted INTEGER;
