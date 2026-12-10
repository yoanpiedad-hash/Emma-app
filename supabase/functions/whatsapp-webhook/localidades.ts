// 10/12 (tanda 3, agencia): localidades de Uruguay → departamento, para no preguntarle a la clienta lo que se sabe.
// Única en la lista → se completa sola. Parecida (error de tipeo) → se confirma ("¿Las Piedras, Canelones?").
// En dos departamentos → se confirma con los dos ("¿San Antonio, de Canelones o de Salto?"). No aparece → se pregunta.
// Los barrios de la lista de Grisal (barrioDe en tools.ts) cuentan como Montevideo, o Canelones si son de esa zona.

const L: Record<string, string> = {
  Montevideo: 'Montevideo, Santiago Vázquez, Pajas Blancas, Abayubá, Colón, Portones, Tres Cruces, Piedras Blancas, Paso Molino, Cerro, Unión, Malvín, Carrasco, Pocitos, Punta Carretas, Sayago, Peñarol, Manga, Casavalle, Maroñas, Belvedere, Prado, Aguada, Cordón, Centro, Ciudad Vieja, Buceo, Parque Batlle, La Blanqueada, Punta Gorda, Lezica, Melilla, Casabó, La Teja, Nuevo París, Paso de la Arena, Toledo Chico, Punta de Rieles, Villa García, Jardines del Hipódromo, Flor de Maroñas, Villa Española, Goes, Reducto, Brazo Oriental, Atahualpa, Capurro, Bella Vista, Larrañaga, Villa Dolores, Malvín Norte, Las Canteras, Carrasco Norte, Bañados de Carrasco, Cerro Norte, Casavalle, Conciliación, Paso de las Duranas, Aires Puros, Jacinto Vera, La Figurita, Palermo, Barrio Sur, Parque Rodó, La Comercial, Villa Muñoz, Mercado Modelo, Nuevo Centro',
  Canelones: 'Canelones, Santa Lucía, Las Piedras, La Paz, Progreso, Pando, Barros Blancos, Joaquín Suárez, Toledo, Suárez, Sauce, Empalme Olmos, Olmos, Atlántida, Parque del Plata, La Floresta, Salinas, Marindia, Pinamar, Neptunia, Solymar, Lagomar, El Pinar, Shangrilá, San José de Carrasco, Colonia Nicolich, Paso Carrasco, Ciudad de la Costa, Barra de Carrasco, Lomas de Solymar, Médanos de Solymar, Colinas de Solymar, Parque Carrasco, Lomas de Carrasco, Costa Azul, Cuchilla Alta, Jaureguiberry, Santa Lucía del Este, Biarritz, Las Vegas, Las Brujas, Guazú-Virá, San Luis, Los Titanes, La Tuna, Araminda, Argentino, Santa Ana, Bello Horizonte, Estación Atlántida, Villa Argentina, Las Toscas, Soca, Tala, San Ramón, San Jacinto, San Bautista, Santa Rosa, Migues, Montes, Los Cerrillos, Cerrillos, Aguas Corrientes, Juanicó, Villa Crespo, 18 de Mayo, Dieciocho de Mayo, Villa San José, Haras del Lago, Fortín de Santa Rosa, Totoral del Sauce, Camino del Andaluz, Villa Aeroparque, Altos de la Tahona, La Tahona, Villa Felicidad, Fracción sobre Ruta 74, San Antonio, Castellanos, Paso de la Cadena, Piedra del Toro, Cruz de los Caminos, Rinconada, Atlántida Norte, Parque del Plata Norte, Sofía Santos, Emilio Castelar, Viejo Molino, El Galeón, Remanso de Neptunia, Pinares de Solymar, Seis Hermanos, Villa Hadita, Barrio Copola, Instrucciones, Villa Nueva',
  Maldonado: 'Maldonado, San Carlos, Punta del Este, Piriápolis, Pan de Azúcar, Aiguá, Garzón, José Ignacio, La Barra, Manantiales, Solís Grande, Gregorio Aznárez, Las Flores, Playa Hermosa, Playa Verde, Punta Colorada, Punta Ballena, Balneario Buenos Aires, Cerro Pelado, Maldonado Nuevo, Pinares, El Tesoro, Sauce de Portezuelo, Ocean Park, Chihuahua, Las Grutas, Bella Vista, Nueva Carrara, Hipódromo, Balneario Solís, Punta Negra, Estación Las Flores, Los Talas, Pueblo Edén, Faro José Ignacio',
  Rocha: 'Rocha, Chuy, Castillos, Lascano, La Paloma, La Coronilla, Punta del Diablo, Cabo Polonio, Aguas Dulces, Barra de Valizas, Valizas, La Pedrera, Cebollatí, Velázquez, 18 de Julio, Dieciocho de Julio, San Luis al Medio, La Aguada, Costa Azul, Arachania, Barra de Chuy, Puimayen, Punta Rubia, Diamante, Antoniópolis, San Antonio',
  Lavalleja: 'Minas, José Pedro Varela, Solís de Mataojo, José Batlle y Ordóñez, Batlle y Ordóñez, Mariscala, Pirarajá, Zapicán, Villa Serrana, Aramendía, Polanco, Illescas, Villa del Rosario',
  Florida: 'Florida, Sarandí Grande, Casupá, Fray Marcos, 25 de Mayo, Veinticinco de Mayo, 25 de Agosto, Veinticinco de Agosto, Cardal, Nico Pérez, Capilla del Sauce, Mendoza, Mendoza Chico, Independencia, Cerro Colorado, Goñi, Polanco del Yí, Cerro Chato, La Cruz, Valentines',
  Durazno: 'Durazno, Sarandí del Yí, Villa del Carmen, Blanquillo, Carlos Reyles, Centenario, Santa Bernardina, Cerro Chato, Feliciano, Carmen',
  Flores: 'Trinidad, Ismael Cortinas, Andresito, Juan José Castro, La Casilla, Cerro Colorado',
  'San José': 'San José de Mayo, Ciudad del Plata, Libertad, Rodríguez, Villa Rodríguez, Ecilda Paullier, Puntas de Valdez, Raigón, Playa Pascual, Delta del Tigre, Kiyú, Mal Abrigo, Juan Soler, Rafael Perazza, Santa Mónica, Safici, Monte Grande, González, Ituzaingó, Rincón del Pino, Villa María, Boca del Cufré',
  Colonia: 'Colonia del Sacramento, Colonia, Carmelo, Nueva Palmira, Juan Lacaze, Juan L. Lacaze, Nueva Helvecia, Colonia Suiza, Rosario, Tarariras, Ombúes de Lavalle, Florencio Sánchez, Colonia Valdense, Miguelete, Conchillas, Semillero, Riachuelo, Colonia Miguelete, Cufré, Agraciada, Santa Ana, Artilleros, El Ensueño, Los Pinos, Radial Hernández, Cerro Carmelo, Puerto Inglés',
  Soriano: 'Mercedes, Dolores, Cardona, Palmitas, José Enrique Rodó, Villa Soriano, Risso, Santa Catalina, Egaña, Chacras de Dolores, Agraciada, Cañada Nieto',
  'Río Negro': 'Fray Bentos, Young, Nuevo Berlín, San Javier, Algorta, Grecco, Sarandí de Navarro, Los Arrayanes, Las Cañas, Paso de los Mellizos',
  Paysandú: 'Paysandú, Guichón, Quebracho, Chapicuy, Lorenzo Geyres, Piedras Coloradas, Porvenir, Tambores, Nuevo Paysandú, San Félix, Casa Blanca, Orgoroso, Merinos, Piñera',
  Salto: 'Salto, Constitución, Belén, San Antonio, Colonia Lavalleja, Rincón de Valentín, Termas del Daymán, Daymán, Termas del Arapey, Pueblo Fernández, Colonia Itapebí, Saucedo, Albisu',
  Artigas: 'Artigas, Bella Unión, Tomás Gomensoro, Baltasar Brum, Sequeira, Pueblo Sequeira, Javier de Viana, Cuaró, Coronado',
  Rivera: 'Rivera, Tranqueras, Vichadero, Minas de Corrales, Santa Teresa, Masoller, Lapuente, Moirones',
  Tacuarembó: 'Tacuarembó, Paso de los Toros, San Gregorio de Polanco, Ansina, Las Toscas, Curtina, Tambores, Achar, Cuchilla de Peralta, Clara, Caraguatá, Sauce de Batoví, Pueblo del Barro, Paso Bonilla, Montevideo Chico',
  'Cerro Largo': 'Melo, Río Branco, Fraile Muerto, Aceguá, Isidoro Noblía, Noblía, Tupambaé, Plácido Rosas, Arbolito, Ramón Trigo, Arévalo, Bañado de Medina, Lago Merín, Centurión',
  'Treinta y Tres': 'Treinta y Tres, Vergara, Santa Clara de Olimar, Cerro Chato, General Enrique Martínez, La Charqueada, Charqueada, Rincón, Valentines, Villa Sara, Ejido de Treinta y Tres, Arrozal Treinta y Tres',
};
// Cada departamento también se nombra por sí mismo (la capital lleva el nombre, salvo las de abajo).
const CAPITALES: Record<string, string> = { Lavalleja: 'Minas', 'Cerro Largo': 'Melo', Soriano: 'Mercedes', 'Río Negro': 'Fray Bentos', Flores: 'Trinidad', 'San José': 'San José de Mayo', Colonia: 'Colonia del Sacramento' };

export const normLoc = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[.,;:()"'´`-]/g, ' ').replace(/\b(ciudad de|localidad de)\b/g, ' ').replace(/\s+/g, ' ').trim();

const IDX = new Map<string, { nombre: string; deptos: string[] }>();
function sumar(nombre: string, dep: string) {
  const k = normLoc(nombre); if (!k) return;
  const e = IDX.get(k) || { nombre, deptos: [] };
  if (!e.deptos.includes(dep)) e.deptos.push(dep);
  IDX.set(k, e);
}
for (const [dep, txt] of Object.entries(L)) for (const n of txt.split(',')) sumar(n.trim(), dep);
// Los nombres de departamento solos: "San José" o "Colonia" son el departamento (aunque haya una ciudad homónima en otro lado).
for (const dep of Object.keys(L)) { const k = normLoc(dep); IDX.set(k, { nombre: dep, deptos: [dep] }); }
for (const [dep, cap] of Object.entries(CAPITALES)) IDX.set(normLoc(cap), { nombre: cap, deptos: [dep] });
export const DEPARTAMENTOS = Object.keys(L);

function lev(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let min = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < min) min = cur[j]; }
    if (min > max) return max + 1; prev = cur;
  }
  return prev[b.length];
}

export type Loc = { tipo: 'unica'; nombre: string; depto: string } | { tipo: 'parecida'; nombre: string; depto: string } | { tipo: 'varios'; nombre: string; deptos: string[] } | { tipo: 'ninguna' };

/** Busca la localidad. Exacta y en un solo departamento → 'unica'. */
export function buscarLocalidad(txt: unknown, barrioDe?: (t: string) => string | null): Loc {
  const k = normLoc(txt);
  if (!k) return { tipo: 'ninguna' };
  const e = IDX.get(k), bd = barrioDe ? barrioDe(String(txt ?? '')) : null;
  if (e) {
    // Un barrio de la lista de Grisal que también es localidad de otro departamento ("Ituzaingó"): se confirma
    const ds = bd && !e.deptos.includes(bd) ? [bd, ...e.deptos] : e.deptos;
    return ds.length === 1 ? { tipo: 'unica', nombre: e.nombre, depto: ds[0] } : { tipo: 'varios', nombre: e.nombre, deptos: ds };
  }
  if (bd) return { tipo: 'unica', nombre: String(txt ?? '').trim(), depto: bd };
  // Error de tipeo: una letra (o dos en nombres largos) de diferencia, y un solo candidato
  const max = k.length >= 10 ? 2 : k.length >= 5 ? 1 : 0;
  if (!max) return { tipo: 'ninguna' };
  const cand: { nombre: string; deptos: string[] }[] = [];
  for (const [kk, v] of IDX) if (lev(k, kk, max) <= max) cand.push(v);
  if (cand.length === 1) return cand[0].deptos.length === 1 ? { tipo: 'parecida', nombre: cand[0].nombre, depto: cand[0].deptos[0] } : { tipo: 'varios', nombre: cand[0].nombre, deptos: cand[0].deptos };
  return { tipo: 'ninguna' };
}

/** Lo que viene después del nombre de la agencia ("DAC Las Piedras" → "Las Piedras"; "DAC de Sauce" → "Sauce"; "DAC" → "").
 * Solo saca la empresa y "agencia/sucursal": "de"/"del" quedan (Rincón del Pino, Paso de los Toros). */
export function sucursalDe(agencia: unknown): string {
  return String(agencia ?? '').replace(/\b(agencia|sucursal|dac|n[uú]ñez|nunez|correo|uruguayo)\b/gi, ' ').replace(/\b(a\s+)?(domicilio|mi\s+casa)\b/gi, ' ')
    .replace(/[·,.\-]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(de|del|en|a)\s+/i, '').trim();
}
/** Pide a domicilio en el mismo texto de la agencia ("DAC a domicilio", "DAC a mi casa"). */
export const agenciaPideCasa = (agencia: unknown) => /\b(domicilio|a\s+mi\s+casa|a\s+casa)\b/i.test(String(agencia ?? ''));
const CALLE = /^(av|avda|avenida|calle|ruta|bulevar|bv|blvr|esq|esquina|camino|rambla)\b|^\d/i;
/** La localidad que nombra la sucursal: el texto entero o el principio seguido de una calle ("Portones Av Italia"). */
export function localidadDeSucursal(suc: string, barrioDe?: (t: string) => string | null): string {
  if (!suc) return '';
  if (buscarLocalidad(suc, barrioDe).tipo !== 'ninguna') return suc;
  const ws = suc.split(' ');
  for (let i = ws.length - 1; i > 0; i--) { const t = ws.slice(0, i).join(' '), resto = ws.slice(i).join(' '); const l = buscarLocalidad(t, barrioDe); if ((l.tipo === 'unica' || l.tipo === 'varios') && CALLE.test(resto)) return t; }
  return '';
}

/** Nombre del departamento tal como se guarda ("canelones" → "Canelones"), o el texto tal cual si no es uno. */
export function deptoCanon(t: unknown): string {
  const k = normLoc(t); const d = DEPARTAMENTOS.find((x) => normLoc(x) === k);
  return d || String(t ?? '').trim();
}
