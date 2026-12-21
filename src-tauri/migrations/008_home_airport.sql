-- aeroporto de origem (Ajustes): quem já tem voos ganha a origem mais usada; banco novo começa sem
INSERT OR IGNORE INTO settings(key,value)
SELECT 'home_airport', json_extract(params_json,'$.origin') o FROM monitors
WHERE kind='flight' AND archived_at IS NULL AND o IS NOT NULL GROUP BY o ORDER BY count(*) DESC LIMIT 1;
