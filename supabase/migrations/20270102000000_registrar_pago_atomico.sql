-- 02/01/2027 (Auditoría de Mabel, decisión 5, Yoan "Sí, va"): cada pago se guarda todo junto o nada.
-- Inserta las filas de pagos y actualiza los pedidos en UNA transacción. Si un pedido cambió mientras se guardaba
-- (su "actualizado" ya no coincide), lanza "conflicto" y no queda nada guardado: ni la fila ni ningún pedido.
-- La usan Mabel (whatsapp-webhook) para el pago entero, el pago en partes, el envío aparte y el Correo a domicilio.
-- Vuelta atrás: drop function public.registrar_pago_atomico(jsonb, jsonb);  (Mabel vuelve sola al camino de antes)
create or replace function public.registrar_pago_atomico(p_pagos jsonb, p_pedidos jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  x jsonb;
  n int;
begin
  if p_pagos is not null and jsonb_typeof(p_pagos) = 'array' and jsonb_array_length(p_pagos) > 0 then
    insert into public.pagos (id, pedido_id, cuenta, monto, fecha, comprobante, datos, borrado)
    select e->>'id', e->>'pedido_id', e->>'cuenta', (e->>'monto')::numeric,
           coalesce((e->>'fecha')::timestamptz, now()), e->>'comprobante', coalesce(e->'datos', '{}'::jsonb), false
    from jsonb_array_elements(p_pagos) e;
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_pedidos, '[]'::jsonb)) loop
    update public.pedidos
       set estado = coalesce(x->>'estado', 'pendiente'),
           entrega = coalesce(x->>'entrega', 'sin_definir'),
           datos = x->'datos',
           actualizado = now()
     where id = x->>'id' and actualizado = (x->>'actualizado')::timestamptz;
    get diagnostics n = row_count;
    if n = 0 then
      raise exception 'conflicto: el pedido % cambió mientras se guardaba', x->>'id' using errcode = '40001';
    end if;
  end loop;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.registrar_pago_atomico(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.registrar_pago_atomico(jsonb, jsonb) to service_role;
