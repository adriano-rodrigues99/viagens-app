-- quando os parâmetros do monitor mudaram: checagens anteriores deixam de ser base do diff e do gráfico
ALTER TABLE monitors ADD COLUMN params_changed_at TEXT;
