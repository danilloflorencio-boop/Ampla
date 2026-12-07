// Mês como FILTRO de visão. O monitor roda mês a mês, mas uma campanha pode atravessar meses:
// o ritmo de cada linha continua calculado pelo período inteiro dela (início ao fim, como no plano).
// O filtro só escolhe o que aparece: as linhas cujo período toca o mês e o gasto feito dentro dele.
// Mês = texto 'AAAA-MM'; vazio = todos os meses.

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const NOMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export const mesDe = (iso) => (iso ? String(iso).slice(0, 7) : '');
export const mesValido = (mes) => MES.test(String(mes || ''));

/** Primeiro e último dia do mês ('2026-02' → 2026-02-01 a 2026-02-28). */
export function limitesDoMes(mes) {
  if (!mesValido(mes)) return null;
  const [a, m] = mes.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { inicio: `${mes}-01`, fim: `${mes}-${String(ultimo).padStart(2, '0')}` };
}

/** O período (início a fim, inclusivo) toca o mês? Sem mês, tudo passa. */
export function tocaMes(inicio, fim, mes) {
  const l = limitesDoMes(mes);
  if (!l) return true;
  return !!inicio && !!fim && inicio <= l.fim && fim >= l.inicio;
}

/** Meses de um período, em ordem ('2026-11-15' a '2027-01-10' → 2026-11, 2026-12, 2027-01). */
export function mesesEntre(inicio, fim) {
  if (!inicio || !fim || inicio > fim) return [];
  const out = [];
  let [a, m] = mesDe(inicio).split('-').map(Number);
  const alvo = mesDe(fim);
  for (let i = 0; i < 600; i++) {
    const mes = `${a}-${String(m).padStart(2, '0')}`;
    out.push(mes);
    if (mes === alvo) break;
    m++; if (m > 12) { m = 1; a++; }
  }
  return out;
}

/** "dezembro de 2026". */
export function rotuloMes(mes) {
  if (!mesValido(mes)) return 'todos os meses';
  const [a, m] = mes.split('-').map(Number);
  return `${NOMES[m - 1]} de ${a}`;
}

/** Meses com alguma linha nos planos ativos, mais o mês da referência; do mais recente ao mais antigo. */
export function mesesDosPlanos(planos, ref) {
  const s = new Set(ref ? [mesDe(ref)] : []);
  for (const p of planos) for (const l of p?.linhas || []) for (const mes of mesesEntre(l.inicio, l.fim)) s.add(mes);
  return [...s].filter(mesValido).sort().reverse();
}

/**
 * Gasto dentro do mês, por linha, a partir das alocações diárias (vinculo.js). Só dias fechados:
 * o dia de referência é parcial e fica fora, como no resto do monitor. Centavos.
 * @returns {Map<string, number>} linhaId → gasto no mês
 */
export function gastoNoMes(alocacoes, mes, ref) {
  const l = limitesDoMes(mes);
  const out = new Map();
  if (!l) return out;
  for (const a of alocacoes || []) {
    if (a.data < l.inicio || a.data > l.fim || (ref && a.data >= ref)) continue;
    out.set(a.linhaId, (out.get(a.linhaId) || 0) + (a.gasto || 0));
  }
  return out;
}
