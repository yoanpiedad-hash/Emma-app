// Prueba de la regla "nueva que no contesta el total" (datos inventados, sin base).
// Correr: node --experimental-strip-types herramientas/prueba-nuevas.mjs
import { equipoEscribio, sinHistorialViejo } from '../supabase/functions/whatsapp-recordatorios/nuevas.ts';
const d = '2027-01-05T', tot = [d + '01:00:00Z'], r1 = Date.parse(d + '20:30:00Z'); // R1 17:30 de Uruguay
const e = (h, texto, tipo = 'text') => ({ direccion: 'echo', tipo, texto, creado: d + h }), i = (h) => ({ direccion: 'in', tipo: 'text', texto: 'hola', creado: d + h });
const q = '¿Lo pasás a buscar o te lo mando?';
const casos = [
  ['callada y escrita: se saltea', [e('19:40:00Z', q)], true],
  ['callada sin escribir: R1', [], false],
  ['ella escribió antes: R1', [i('15:00:00Z'), e('19:40:00Z', q)], false],
  ['contestó después del equipo: se saltea', [e('19:40:00Z', q), i('19:50:00Z')], true],
  ['escrita hace más de 3 h: R1', [e('16:00:00Z', q)], false],
  ['difusión del vivo: R1', [e('19:40:00Z', '¡Arrancó el vivo! ¿Entrás?')], false],
  ['mensaje suelto sin pregunta: R1', [e('19:40:00Z', 'Feliz año bellas')], false],
  ['audio del equipo: se saltea', [e('19:40:00Z', '', 'audio')], true],
  ['recordatorio desde el celular: R1', [e('19:40:00Z', 'Este es un mensaje automático de Emma ¿?')], false],
];
let mal = 0;
for (const [n, m, esp] of casos) { const ok = !!equipoEscribio(m, tot, r1) === esp; if (!ok) mal++; console.log(ok ? 'bien' : 'MAL ', n); }
if (equipoEscribio([e('19:40:00Z', q)], [], r1) !== null) { mal++; console.log('MAL  sin total'); }
if (!sinHistorialViejo({ datos: { historialViejo: [] } }) || sinHistorialViejo({ datos: { historialViejo: [1] } })) { mal++; console.log('MAL  historial'); }
console.log(mal ? mal + ' mal' : 'todo bien'); process.exit(mal ? 1 : 0);
