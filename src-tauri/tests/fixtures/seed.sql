-- Viagens de exemplo pros testes (era a migração 003; o app novo começa vazio).
INSERT INTO trips(name,created_at) VALUES('Argentina',strftime('%Y-%m-%dT%H:%M:%S','now','localtime'));
INSERT INTO trips(name,created_at) VALUES('Bolívia e Colômbia',strftime('%Y-%m-%dT%H:%M:%S','now','localtime'));
WITH dest(trip,code,ord) AS (VALUES('Argentina','AEP',1),('Bolívia e Colômbia','VVI',2),('Bolívia e Colômbia','LPB',3),
       ('Bolívia e Colômbia','BOG',4),('Bolívia e Colômbia','CTG',5),('Bolívia e Colômbia','MDE',6)),
     win(f,t,ord) AS (VALUES('2027-02-14','2027-02-28',1),('2027-03-01','2027-05-31',2))
INSERT INTO monitors(trip_id,kind,title,params_json,created_at)
SELECT (SELECT max(id) FROM trips WHERE name=dest.trip), 'flight', 'FLN → '||code,
       json_object('origin','FLN','destination',code,'window',json_object('from',f,'to',t),
                   'durations',json('[6,7,8]'),'adults',4),
       strftime('%Y-%m-%dT%H:%M:%S','now','localtime')
FROM dest, win ORDER BY dest.ord, win.ord;
INSERT INTO monitors(trip_id,kind,title,params_json,created_at) VALUES(NULL,'cruise','Cruzeiros fevereiro',
  '{"guests":2,"lines":["msc","costa"],"month":"2027-02","ports":["ITJ","CBU"]}',
  strftime('%Y-%m-%dT%H:%M:%S','now','localtime'));
