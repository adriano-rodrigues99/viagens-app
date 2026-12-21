/** Sem `trip`: primeira vez que abre. Com `trip`: viagem sem monitores. */
export default function EmptyState({ trip, onNew }: { trip?: string; onNew?: (kind?: "flight" | "cruise") => void }) {
  if (trip)
    return (
      <div className="empty empty-trip">
        <p className="t-title">{trip} ainda está vazia</p>
        <p className="t-body muted">Adicione o voo e, quando chegar a fase 2, o hotel. Cada um aparece aqui com o preço de hoje.</p>
        <div className="empty-actions">
          <button type="button" className="btn btn-primary" onClick={() => onNew?.("flight")}>Adicionar voo</button>
          <button type="button" className="btn" onClick={() => onNew?.("cruise")}>Adicionar cruzeiro</button>
        </div>
      </div>
    );
  return (
    <div className="empty">
      <div className="empty-art" aria-hidden><span className="empty-sun" /><span className="empty-sea" /></div>
      <h2 className="t-trip-title-sm">Pra onde você quer ir?</h2>
      <p className="t-body muted">Crie um monitor de passagem ou cruzeiro. O app checa a cada 2h e só avisa quando o preço mexe.</p>
      <button type="button" className="btn btn-primary" onClick={() => onNew?.()}>Criar primeiro monitor</button>
      <p className="empty-hint">ou aperte ⌘K e digite "floripa rio"</p>
    </div>
  );
}
