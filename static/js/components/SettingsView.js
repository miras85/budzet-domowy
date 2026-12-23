import { ICON_PATHS, COLORS } from '../icons.js?v=51';

export default {
    props: ['categories', 'overrides', 'newCategoryName', 'newOverride', 'security', 'userRole', 'banking', 'learnedPatterns'],
    emits: ['update:newCategoryName', 'add-category', 'update-category', 'delete-category', 'add-override', 'delete-override', 'change-password', 'register-user', 'banking-connect', 'banking-sync', 'banking-import', 'load-patterns', 'delete-pattern'],
    data() {
        return {
            iconPaths: ICON_PATHS,
            colors: COLORS,
            formCat: { id: null, name: '', icon: 'tag', color: '#94a3b8' },
            showIconPicker: false,
            showPatterns: false,
            patternSearch: ''
        }
    },
    computed: {
        filteredPatterns() {
            const list = this.learnedPatterns || [];
            const q = (this.patternSearch || '').trim().toLowerCase();
            if (!q) return list;
            return list.filter(p =>
                (p.merchant_token || '').toLowerCase().includes(q) ||
                (p.category_name || '').toLowerCase().includes(q)
            );
        },
        nextSlotFormatted() {
            if (!this.banking || !this.banking.nextSlotAvailableAt) return '';
            const d = new Date(this.banking.nextSlotAvailableAt);
            if (Number.isNaN(d.getTime())) return '';
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            const mo = String(d.getMonth() + 1).padStart(2, '0');
            return `${hh}:${mm} (${dd}.${mo})`;
        }
    },
    methods: {
        togglePatterns() {
            this.showPatterns = !this.showPatterns;
            if (this.showPatterns) {
                this.$emit('load-patterns');
            }
        },
        handleSubmit() {
            if(!this.formCat.name) return;
            if (this.formCat.id) {
                const originalCat = this.categories.find(c => c.id === this.formCat.id);
                this.$emit('update-category', {
                    id: this.formCat.id,
                    name: this.formCat.name,
                    icon_name: this.formCat.icon,
                    color: this.formCat.color,
                    limit: originalCat ? originalCat.monthly_limit : 0
                });
            } else {
                this.$emit('add-category', {
                    name: this.formCat.name,
                    icon: this.formCat.icon,
                    color: this.formCat.color
                });
            }
            this.resetForm();
        },
        editCategory(cat) {
            if (this.userRole !== 'admin') return;
            this.formCat = {
                id: cat.id,
                name: cat.name,
                icon: cat.icon_name || 'tag',
                color: cat.color || '#94a3b8'
            };
            this.showIconPicker = true;
            const scroller = this.$el?.closest?.('.overflow-y-auto');
            if (scroller) scroller.scrollTo({ top: 0, behavior: 'smooth' });
            else window.scrollTo({ top: 0, behavior: 'smooth' });
        },
        resetForm() {
            this.formCat = { id: null, name: '', icon: 'tag', color: '#94a3b8' };
            this.showIconPicker = false;
        }
    },
    template: `
    <div class="px-6">
        <h2 class="text-xl font-bold text-white mb-6 mt-4">Ustawienia</h2>

        <!-- KATEGORIE — tylko admin może edytować -->
        <div class="glass-panel p-5 rounded-2xl mb-6">
            <h3 class="font-bold text-slate-200 mb-4">Kategorie</h3>
            <p v-if="userRole === 'admin'" class="text-xs text-slate-400 mb-2">Kliknij kategorię poniżej, aby ją edytować.</p>
            <p v-else class="text-xs text-slate-500 mb-2">👁️ Tryb podglądu — tylko odczyt</p>

            <div v-if="userRole === 'admin'" class="bg-slate-800/50 p-3 rounded-xl border border-slate-700 mb-4 transition-all" :class="formCat.id ? 'border-blue-500 ring-1 ring-blue-500/50' : ''">
                <div class="flex gap-2 mb-3">
                    <button @click="showIconPicker = !showIconPicker" class="w-12 h-12 rounded-xl flex items-center justify-center border border-slate-600 transition-all" :style="{ backgroundColor: formCat.color + '20', borderColor: formCat.color }">
                        <svg viewBox="0 0 256 256" fill="currentColor" class="w-6 h-6" :style="{ color: formCat.color }">
                            <path :d="iconPaths[formCat.icon]"/>
                        </svg>
                    </button>
                    <input v-model="formCat.name" type="text" :placeholder="formCat.id ? 'Edytuj nazwę' : 'Nowa kategoria'" class="input-dark flex-1 p-2 rounded-xl text-sm">
                    <button @click="handleSubmit" class="w-12 rounded-xl font-bold text-xl shadow-lg transition-colors flex items-center justify-center" :class="formCat.id ? 'bg-green-600 text-white' : 'bg-blue-600 text-white'">{{ formCat.id ? '✓' : '+' }}</button>
                    <button v-if="formCat.id" @click="resetForm" class="w-12 rounded-xl font-bold text-xl bg-slate-700 text-slate-400">✕</button>
                </div>
                <div v-if="showIconPicker" class="animate-fade-in border-t border-slate-700 pt-3">
                    <div class="text-[10px] text-slate-400 uppercase font-bold mb-2">Wybierz kolor</div>
                    <div class="flex flex-wrap gap-2 mb-4">
                        <div v-for="c in colors" :key="c" @click="formCat.color = c" class="w-6 h-6 rounded-full cursor-pointer border-2 transition-transform active:scale-90" :class="formCat.color === c ? 'border-white' : 'border-transparent'" :style="{ backgroundColor: c }"></div>
                    </div>
                    <div class="text-[10px] text-slate-400 uppercase font-bold mb-2">Wybierz ikonę</div>
                    <div class="grid grid-cols-6 gap-2 max-h-60 overflow-y-auto pr-1">
                        <div v-for="(path, name) in iconPaths" :key="name" @click="formCat.icon = name" class="aspect-square rounded-lg flex items-center justify-center cursor-pointer hover:bg-white/5 transition-colors" :class="formCat.icon === name ? 'bg-white/10 ring-1 ring-white/30' : ''">
                            <svg viewBox="0 0 256 256" fill="currentColor" class="w-5 h-5 text-slate-300">
                                <path :d="path"/>
                            </svg>
                        </div>
                    </div>
                </div>
            </div>

            <div class="flex flex-wrap gap-2">
                <div v-for="cat in categories" :key="cat.id"
                     @click="editCategory(cat)"
                     class="pl-2 pr-2 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all"
                     :class="[formCat.id === cat.id ? 'ring-2 ring-white' : '', userRole === 'admin' ? 'cursor-pointer active:scale-95 hover:brightness-110' : 'cursor-default']"
                     :style="{ backgroundColor: (cat.color || '#64748b') + '15', borderColor: (cat.color || '#64748b') + '30', color: (cat.color || '#64748b') }">
                    <svg viewBox="0 0 256 256" fill="currentColor" class="w-4 h-4">
                        <path :d="iconPaths[cat.icon_name || 'tag'] || iconPaths['tag']"/>
                    </svg>
                    {{ cat.name }}
                    <button v-if="userRole === 'admin'" @click.stop="$emit('delete-category', cat.id)" class="hover:text-white ml-1 p-1 rounded-full hover:bg-black/20">×</button>
                </div>
            </div>
        </div>

        <!-- WYJĄTKI DNIA WYPŁATY — tylko admin -->
        <div v-if="userRole === 'admin'" class="glass-panel p-5 rounded-2xl mb-6">
            <h3 class="font-bold text-slate-200 mb-4">Wyjątki Dnia Wypłaty</h3>
            <div class="flex gap-2 mb-4">
                <input v-model="newOverride.year" type="number" placeholder="Rok" class="input-dark w-20 p-2 rounded-lg text-center">
                <select v-model="newOverride.month" class="input-dark flex-1 p-2 rounded-lg">
                    <option v-for="m in 12" :value="m">{{ m }}</option>
                </select>
                <input v-model="newOverride.day" type="number" placeholder="Dzień" class="input-dark w-16 p-2 rounded-lg text-center">
                <button @click="$emit('add-override')" class="bg-blue-600 text-white px-4 rounded-lg font-bold">+</button>
            </div>
            <div class="space-y-2">
                <div v-for="ov in overrides" :key="ov.id" class="flex justify-between items-center bg-slate-800 p-3 rounded-lg">
                    <div class="text-sm text-slate-200">
                        <span class="font-bold">{{ ov.year }}-{{ String(ov.month).padStart(2, '0') }}</span>: Wypłata {{ ov.day }}-go
                    </div>
                    <button @click="$emit('delete-override', ov.id)" class="text-red-400 text-xs font-bold">USUŃ</button>
                </div>
            </div>
        </div>

        <!-- BEZPIECZEŃSTWO -->
        <div class="glass-panel p-5 rounded-2xl mb-6 border-l-4 border-blue-500">
            <h3 class="font-bold text-slate-200 mb-4">Bezpieczeństwo</h3>

            <!-- Zmiana hasła — dla wszystkich -->
            <div class="mb-6">
                <h4 class="text-xs text-slate-400 uppercase font-bold mb-2">Zmień swoje hasło</h4>
                <div class="space-y-2">
                    <input v-model="security.oldPassword" type="password" placeholder="Stare hasło" class="input-dark w-full p-2 rounded-lg text-sm">
                    <input v-model="security.newPassword" type="password" placeholder="Nowe hasło" class="input-dark w-full p-2 rounded-lg text-sm">
                    <button @click="$emit('change-password')" class="w-full bg-slate-700 hover:bg-blue-600 text-white py-2 rounded-lg text-xs font-bold transition-colors">Zatwierdź zmianę</button>
                </div>
            </div>

            <!-- Zaproszenie — tylko admin -->
            <div v-if="userRole === 'admin'">
                <h4 class="text-xs text-slate-400 uppercase font-bold mb-2">Zaproś domownika</h4>
                <p class="text-xs text-slate-400 mb-3">Wygeneruj jednorazowy link zaproszenia (ważny 48h)</p>
                <button @click="$emit('register-user')" class="w-full bg-slate-700 hover:bg-green-600 text-white py-2 rounded-lg text-xs font-bold transition-colors">🔗 Generuj link zaproszenia</button>
                <div v-if="security.inviteLink" class="mt-3 p-3 bg-slate-800 rounded-lg">
                    <p class="text-xs text-slate-400 mb-1">Link zaproszenia (skopiuj i wyślij):</p>
                    <p class="text-xs text-green-400 break-all font-mono">{{ security.inviteLink }}</p>
                    <p class="text-xs text-slate-500 mt-1">Wygasa: {{ security.inviteExpires }}</p>
                </div>
            </div>
        </div>

        <!-- ING BANKING — tylko admin -->
                <div v-if="userRole === 'admin'" class="glass-panel p-5 rounded-2xl mb-6 border-l-4 border-orange-500">
                    <h3 class="font-bold text-slate-200 mb-4">🏦 ING Bank — Automatyczny Import</h3>

                    <!-- Status połączenia -->
                    <div v-if="banking.connected" class="mb-4 p-3 bg-green-900/30 border border-green-700 rounded-xl">
                        <div class="flex justify-between items-center">
                            <div>
                                <p class="text-xs text-green-400 font-bold">✅ Połączono z {{ banking.bankName }}</p>
                                <p class="text-xs text-slate-500 mt-1">Ważne do: {{ banking.validUntil }}</p>
                                <p v-if="banking.lastSync" class="text-xs text-slate-500">Ostatni import: {{ banking.lastSync }}</p>
                                <p v-if="banking.daysSinceSync !== null && banking.daysSinceSync > 2" class="text-xs text-yellow-400 font-bold mt-1">
                                    ⚠️ Dane nieaktualne: ostatni udany import {{ banking.daysSinceSync }} dni temu
                                </p>
                                <p v-if="banking.expiringSoon" class="text-xs text-yellow-400 font-bold mt-1">
                                    ⏳ Zgoda bankowa wygasa za {{ banking.daysUntilExpiry }} {{ banking.daysUntilExpiry === 1 ? 'dzień' : 'dni' }}
                                </p>
                            </div>
                            <div class="text-right">
                                <p class="text-xs text-slate-400">Okno 24h:</p>
                                <p class="text-lg font-bold" :class="banking.syncsUsed >= 4 ? 'text-red-400' : 'text-green-400'">
                                    {{ banking.syncsUsed }}/4
                                </p>
                            </div>
                        </div>
                        <button
                            v-if="banking.expiringSoon"
                            @click="$emit('banking-connect')"
                            class="w-full mt-3 bg-yellow-600 hover:bg-yellow-700 text-white py-2 rounded-lg text-xs font-bold transition-colors">
                            🔗 Odnów połączenie
                        </button>
                    </div>
                    <div v-else-if="banking.sessionExpired" class="mb-4 p-3 bg-red-900/30 border border-red-700 rounded-xl">
                        <p class="text-xs text-red-400 font-bold">⚠️ Połączenie z bankiem wygasło</p>
                        <p v-if="banking.lastSync" class="text-xs text-slate-400 mt-1">
                            Ostatni udany import: {{ banking.lastSync }}
                            <span v-if="banking.daysSinceSync !== null">({{ banking.daysSinceSync }} dni temu)</span>
                        </p>
                        <p class="text-xs text-slate-400 mt-1">Połącz ponownie, aby wznowić automatyczny import.</p>
                    </div>
                    <div v-else class="mb-4 p-3 bg-slate-800 border border-slate-600 rounded-xl">
                        <p class="text-xs text-slate-400">❌ Brak połączenia z bankiem</p>
                    </div>

                    <!-- Import z zakresem dat -->
                    <div v-if="banking.connected" class="space-y-3">
                        <h4 class="text-xs text-slate-400 uppercase font-bold">Importuj transakcje</h4>
                        <div class="flex gap-2">
                            <div class="flex-1">
                                <label class="text-xs text-slate-500 mb-1 block">Od</label>
                                <input v-model="banking.dateFrom" type="date" class="input-dark w-full p-2 rounded-lg text-sm">
                            </div>
                            <div class="flex-1">
                                <label class="text-xs text-slate-500 mb-1 block">Do</label>
                                <input v-model="banking.dateTo" type="date" class="input-dark w-full p-2 rounded-lg text-sm">
                            </div>
                        </div>
                        <button
                            @click="$emit('banking-import', banking.dateFrom, banking.dateTo)"
                            :disabled="banking.syncsUsed >= 4 || banking.importing"
                            class="w-full py-2 rounded-lg text-xs font-bold transition-colors"
                            :class="banking.syncsUsed >= 4 ? 'bg-slate-700 text-slate-500 cursor-not-allowed' : 'bg-orange-600 hover:bg-orange-700 text-white'">
                            {{ banking.importing ? '⏳ Importuję...' : '📥 Importuj z ING' }}
                        </button>
                        <button
                            @click="$emit('banking-sync')"
                            :disabled="banking.syncsUsed >= 4 || banking.syncing"
                            class="w-full py-2 rounded-lg text-xs font-bold transition-colors bg-slate-700 hover:bg-slate-600 text-slate-200">
                            {{ banking.syncing ? '⏳ Synchronizuję...' : '🔄 Podgląd (bez importu)' }}
                        </button>
                        <p v-if="banking.syncsUsed >= 4" class="text-xs text-red-400 text-center">
                            Limit 4 zapytań w ostatnich 24h wyczerpany.
                            <span v-if="nextSlotFormatted" class="block font-bold mt-0.5">Kolejny dostępny import: {{ nextSlotFormatted }}</span>
                        </p>
                        <p v-if="banking.lastImportResult" class="text-xs text-green-400 text-center mt-2">
                            {{ banking.lastImportResult }}
                        </p>
                        <div v-if="banking.previewTransactions && banking.previewTransactions.length > 0" class="mt-3 space-y-1 max-h-60 overflow-y-auto">
                            <p class="text-xs text-slate-400 uppercase font-bold mb-2">Podgląd (pierwsze 5):</p>
                            <div v-for="tx in banking.previewTransactions" :key="tx.reference" class="text-xs bg-slate-800 p-2 rounded-lg">
                                <div class="flex justify-between">
                                    <span :class="tx.type === 'expense' ? 'text-red-400' : tx.type === 'income' ? 'text-green-400' : 'text-blue-400'">
                                        {{ tx.type === 'expense' ? '↓' : tx.type === 'income' ? '↑' : '⇄' }} {{ tx.amount }} PLN
                                    </span>
                                    <span class="text-slate-500">{{ tx.date }}</span>
                                </div>
                                <div class="text-slate-400 truncate">{{ tx.description }}</div>
                            </div>
                        </div>
                    </div>

                    <!-- Połącz z bankiem -->
                    <div v-else>
                        <button @click="$emit('banking-connect')" class="w-full bg-orange-600 hover:bg-orange-700 text-white py-2 rounded-lg text-xs font-bold transition-colors">
                            🔗 Połącz z ING Bank Śląski
                        </button>
                    </div>
                </div>

                <!-- WYUCZONE REGUŁY KATEGORYZACJI — tylko admin -->
                <div v-if="userRole === 'admin'" class="glass-panel p-5 rounded-2xl mb-6 border-l-4 border-indigo-500">
                    <button @click="togglePatterns" class="w-full flex justify-between items-center text-left">
                        <div>
                            <h3 class="font-bold text-slate-200">🧠 Wyuczone reguły kategoryzacji</h3>
                            <p class="text-xs text-slate-400 mt-0.5">Automatyczne dopasowania sprzedawca → kategoria</p>
                        </div>
                        <span class="text-slate-400 text-sm font-bold">{{ showPatterns ? '▲' : '▼' }}</span>
                    </button>
                    <div v-if="showPatterns" class="mt-4 animate-fade-in">
                        <input v-model="patternSearch" type="text" placeholder="Szukaj sprzedawcy lub kategorii..." class="input-dark w-full p-2 rounded-lg text-xs mb-3">
                        <div v-if="filteredPatterns.length === 0" class="text-center text-xs text-slate-500 py-4">
                            Brak zapisanych reguł
                        </div>
                        <div v-else class="space-y-2 max-h-72 overflow-y-auto pr-1">
                            <div v-for="p in filteredPatterns" :key="p.id" class="flex justify-between items-center bg-slate-800/80 px-3 py-2 rounded-lg border border-slate-700/60 gap-2">
                                <div class="min-w-0 flex-1">
                                    <div class="text-xs font-bold text-slate-200 truncate">{{ p.merchant_token }}</div>
                                    <div class="text-[11px] flex items-center gap-1.5 mt-0.5">
                                        <span class="w-2 h-2 rounded-full shrink-0" :style="{ backgroundColor: p.category_color }"></span>
                                        <span class="text-slate-400 truncate">{{ p.category_name }}</span>
                                        <span class="text-slate-500">• ×{{ p.hit_count }}</span>
                                    </div>
                                </div>
                                <button @click="$emit('delete-pattern', p.id)" class="text-slate-400 hover:text-red-400 px-2 py-1 rounded text-sm font-bold" title="Usuń regułę" aria-label="Usuń regułę">×</button>
                            </div>
                        </div>
                    </div>
                </div>

                <div v-if="userRole === 'viewer'" class="mt-4 p-3 bg-slate-800/50 rounded-xl text-center">
                    <p class="text-xs text-slate-500">👁️ Tryb podglądu — tylko odczyt</p>
                </div>
            </div>`
}
