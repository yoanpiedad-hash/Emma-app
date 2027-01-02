-- ⚠️ NO ESTÁ CORRIDO (2/1/2027). Preparado para revisar; se corre a mano, con ok de Yoan y SIN VIVO EN CURSO.
-- Qué hace: en lugar de las fichas genéricas "Promo 2x1500" y "Promo 2x1000", una ficha por prenda que comparte los mismos combos.
--   $1.500: JEAN, SHORT, BERMUDA, SHORT POLLERA, VESTIDO · $1.000: REMERA, BODY, MUSCULOSA
-- El nombre lleva la promo ("JEAN 2x1500") para no confundirla con "Jean promo" (2 por $1.800) ni con las fichas que ya se llaman
--   VESTIDO, BODY o SHORT POLLERA, y para que al tipear "2x1500" salgan las 5 juntas.
-- Ojo: los combos de la ficha de $1.500 son 19, no 18: los prmy8a* (de 3 a 20) y el "2x1500" original, que tiene otro id.
--   Por eso se buscan por el modelo que tienen adentro y no por el id. Total: 38 combos.
-- La ficha genérica sigue adentro de los combos: los pedidos ya cargados no cambian y, si se editan, siguen sumando con las nuevas.
-- Prueba del cálculo: node herramientas/prueba-fichas-promo.js

-- ── PASO 1 · Fichas nuevas + combos (no toca lo que ya existe) ──
begin;
do $$
declare
  nmax int; cmax int; k int := 0; f record; g record; n_combos int; cod text;
  unidades constant int := 100;   -- comodín, como las genéricas (es para que no diga "sin stock")
begin
  lock table public.stock, public.modelos, public.promos in share row exclusive mode;
  if exists (select 1 from public.modelos where id like 'mdzpr%') then raise exception 'Ya está corrido (o se corrió y se volvió atrás): no correr de nuevo, avisar'; end if;
  select max(num) into nmax from public.modelos;
  select max(codigo)::int into cmax from public.stock where codigo ~ '^\d{4}$';
  for f in select * from (values
      ('15a', 'mdmy91otos7ue6', 'JEAN 2x1500', 'Jean'), ('15b', 'mdmy91otos7ue6', 'SHORT 2x1500', 'Short'),
      ('15c', 'mdmy91otos7ue6', 'BERMUDA 2x1500', 'Short'), ('15d', 'mdmy91otos7ue6', 'SHORT POLLERA 2x1500', 'Short'),
      ('15e', 'mdmy91otos7ue6', 'VESTIDO 2x1500', 'Vestido'),
      ('10a', 'mdmy91ototah7t', 'REMERA 2x1000', 'Remera'), ('10b', 'mdmy91ototah7t', 'BODY 2x1000', 'Top'),
      ('10c', 'mdmy91ototah7t', 'MUSCULOSA 2x1000', 'Remera')) v(k, vieja, nombre, cat)
  loop
    k := k + 1; cod := lpad((cmax + k)::text, 4, '0');
    select (datos->>'precioVenta')::int as precio into strict g from public.modelos where id = f.vieja and not borrado;   -- mismo precio de lista que la genérica
    insert into public.modelos (id, num, datos, borrado) values ('mdzpr' || f.k, nmax + k, jsonb_build_object(
      'id', 'mdzpr' || f.k, 'num', nmax + k, 'alias', '[]'::jsonb, 'activo', true, 'creado', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'nombre', f.nombre, 'categoria', f.cat, 'tipoTalle', 'unico', 'precioVenta', g.precio), false);
    insert into public.stock (id, codigo, datos, borrado) values ('szpr' || f.k, cod, jsonb_build_object(
      'id', 'szpr' || f.k, 'stock', unidades, 'talle', 'U', 'activo', true, 'codigo', cod, 'modeloId', 'mdzpr' || f.k,
      'categoria', f.cat, 'descripcion', f.nombre, 'precioVenta', g.precio), false);
    -- El movimiento es solo para el historial: corrido desde el SQL Editor no suma al stock (aplicar_movimiento actúa solo con la app)
    insert into public.movimientos (id, stock_id, fecha, cantidad, motivo, ref) values ('mzpr' || f.k, 'szpr' || f.k, now(), unidades, 'ajuste', null);
  end loop;
  -- Los combos de cada genérica suman las fichas nuevas de su grupo (las viejas quedan)
  update public.promos set datos = jsonb_set(datos, '{modelos}', (datos->'modelos') || '["mdzpr15a","mdzpr15b","mdzpr15c","mdzpr15d","mdzpr15e"]'::jsonb)
   where not borrado and datos->'modelos' ? 'mdmy91otos7ue6';
  get diagnostics n_combos = row_count;
  if n_combos <> 19 then raise exception 'Combos de $1.500: esperaba 19 y hay %. No se cambió nada.', n_combos; end if;
  update public.promos set datos = jsonb_set(datos, '{modelos}', (datos->'modelos') || '["mdzpr10a","mdzpr10b","mdzpr10c"]'::jsonb)
   where not borrado and datos->'modelos' ? 'mdmy91ototah7t';
  get diagnostics n_combos = row_count;
  if n_combos <> 19 then raise exception 'Combos de $1.000: esperaba 19 y hay %. No se cambió nada.', n_combos; end if;
end $$;
-- Mirar antes de confirmar: 8 fichas con su código, precio y 100 unidades
select m.num, s.codigo, m.datos->>'nombre' nombre, m.datos->>'precioVenta' precio, s.datos->>'stock' unidades,
  (select count(*) from public.promos p where not p.borrado and p.datos->'modelos' ? m.id) combos   -- 19 cada una
  from public.modelos m join public.stock s on s.datos->>'modeloId' = m.id where m.id like 'mdzpr%' order by m.num;
commit;

-- ── PASO 2 · Archivar las dos genéricas (después de probar en la app 2, 3 y 5 mezcladas en un pedido de prueba) ──
-- update public.modelos set datos = datos || '{"activo": false}' where id in ('mdmy91otos7ue6', 'mdmy91ototah7t');
-- update public.stock   set datos = datos || '{"activo": false}' where datos->>'modeloId' in ('mdmy91otos7ue6', 'mdmy91ototah7t');

-- ── VUELTA ATRÁS ──
-- 1) Las genéricas vuelven a aparecer y las nuevas se archivan. Los combos NO se tocan: así los pedidos que ya tienen fichas nuevas siguen igual.
-- begin;
-- update public.modelos set datos = datos || '{"activo": true}'  where id in ('mdmy91otos7ue6', 'mdmy91ototah7t');
-- update public.stock   set datos = datos || '{"activo": true}'  where datos->>'modeloId' in ('mdmy91otos7ue6', 'mdmy91ototah7t');
-- update public.modelos set datos = datos || '{"activo": false}' where id like 'mdzpr%';
-- update public.stock   set datos = datos || '{"activo": false}' where id like 'szpr%';
-- commit;
-- 2) Solo si además hay que dejar los combos como estaban, y esta cuenta da 0 (pedidos sin pagar con fichas nuevas: perderían la promo al editarlos):
-- select count(distinct p.id) from public.pedidos p, jsonb_array_elements(p.datos->'prendas') x where not p.borrado and p.estado = 'pendiente' and x->>'stockId' like 'szpr%';
-- update public.promos set datos = jsonb_set(datos, '{modelos}', (select jsonb_agg(m) from jsonb_array_elements(datos->'modelos') m where m #>> '{}' not like 'mdzpr%'))
--  where datos->'modelos' ?| array['mdzpr15a', 'mdzpr10a'];
