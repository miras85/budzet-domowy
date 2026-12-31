import * as Utils from '../utils.js';
export default {
    props: ['accounts', 'userRole'],
    emits: ['create-account', 'edit-account', 'delete-account', 'trigger-import'],
    setup() { return { ...Utils }; },
    template: `
    <div class="px-6">
        <div class="flex justify-between items-center mb-6 mt-4">
            <h2 class="text-xl font-bold text-white">Moje konta</h2>
            <button v-if="userRole === 'admin'" @click="$emit('create-account')" class="text-blue-400 text-sm font-bold">+ Dodaj</button>
        </div>
        <div class="grid gap-4">
            <div v-if="accounts.length === 0" class="glass-panel p-8 rounded-2xl text-center text-slate-400 text-sm">
                Brak dodanych kont.
            </div>
            <div v-for="acc in accounts" :key="acc.id" class="glass-panel p-5 rounded-2xl border-l-4" :class="acc.is_savings ? 'border-purple-500' : 'border-blue-500'">
                <div class="flex justify-between items-center">
                    <div>
                        <div class="text-xs text-slate-400 uppercase">{{ acc.type }} <span v-if="acc.is_savings" class="text-purple-400 font-bold">(Oszcz.)</span></div>
                        <div class="font-bold text-lg text-white">{{ acc.name }}</div>
                        <div class="text-xl font-bold text-blue-400 mt-1">{{ formatMoney(acc.balance) }}</div>
                        <div v-if="acc.blocked_funds > 0" class="text-xs text-amber-400 mt-1" title="Blokady kartowe / autoryzacje jeszcze niezaksięgowane (z sald ING)">
                            🔒 Zablokowane środki: {{ formatMoney(acc.blocked_funds) }}
                        </div>
                        <div v-if="acc.bank_booked_balance !== null && acc.bank_booked_balance !== undefined" class="text-xs mt-1">
                            <span v-if="Math.abs(acc.balance_diff) >= 0.01" class="text-amber-400 font-semibold">
                                ⚠️ Różnica vs ING: {{ acc.balance_diff > 0 ? '+' : '' }}{{ formatMoney(acc.balance_diff) }} (w banku: {{ formatMoney(acc.bank_expected_balance ?? acc.bank_booked_balance) }})
                            </span>
                            <span v-else class="text-emerald-400/90">
                                ✓ Saldo zgodne z ING
                            </span>
                        </div>
                    </div>
                    <div class="flex gap-2">
                        <!-- Import CSV ukryty: podstawowa ścieżka to ING (Enable Banking).
                             Kod importu CSV zostaje jako backup - by przywrócić przycisk,
                             zmień v-if z powrotem na userRole === 'admin'. -->
                        <button v-if="false" @click="$emit('trigger-import', acc.id)" class="p-2 bg-slate-800 rounded-lg text-slate-400 hover:text-yellow-400 transition-colors" title="Importuj CSV">📥</button>
                        <button v-if="userRole === 'admin'" @click="$emit('edit-account', acc)" class="p-2 bg-slate-800 rounded-lg text-slate-400 hover:text-blue-400 transition-colors" title="Edytuj konto" aria-label="Edytuj konto">✏️</button>
                        <button v-if="userRole === 'admin'" @click="$emit('delete-account', acc.id)" class="p-2 bg-slate-800 rounded-lg text-slate-400 hover:text-red-500 transition-colors" title="Usuń konto" aria-label="Usuń konto">🗑️</button>
                    </div>
                </div>
            </div>
        </div>
        <div v-if="userRole === 'viewer'" class="mt-4 p-3 bg-slate-800/50 rounded-xl text-center">
            <p class="text-xs text-slate-500">👁️ Tryb podglądu — tylko odczyt</p>
        </div>
    </div>`
}
