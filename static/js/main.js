import { createApp } from 'https://unpkg.com/vue@3/dist/vue.esm-browser.js';
import * as Utils from './utils.js';
import * as API from './api.js?v=63';
import * as Charts from './charts.js';

// Import Komponentów
import LoginView from './components/LoginView.js';
import DashboardView from './components/DashboardView.js?v=62';
import AccountsView from './components/AccountsView.js?v=6';
import GoalsView from './components/GoalsView.js?v=10';
import PaymentsView from './components/PaymentsView.js?v=6';
import SettingsView from './components/SettingsView.js?v=61';
import AddTransactionView from './components/AddTransactionView.js?v=7';
import SearchView from './components/SearchView.js?v=2';
import ImportModal from './components/ImportModal.js?v=2';
import TheNavigation from './components/TheNavigation.js?v=4';
import LoanAlertsModal from './components/LoanAlertsModal.js?v=3';  // NOWY

const app = createApp({
    components: {
        LoginView, DashboardView, AccountsView, GoalsView, PaymentsView, SettingsView, AddTransactionView, SearchView, ImportModal, TheNavigation, LoanAlertsModal
    },
    data() {
        return {
            toasts: [],
            isLoggedIn: !!API.getToken(),
            currentTab: 'dashboard',
            viewMode: 'list',
            periodOffset: 0,
            transitionName: 'slide-next',
            budgetRankingExpanded: false,  // NOWY - domyślnie zwinięty
            editingRecurring: null,
            editingGoal: null,
            showArchivedGoals: false,      // Toggle archiwum
            archivedGoals: [],             // Lista archiwalnych
            
            // Modale
            showAddLoan: false, showPaidLoans: false, showAddGoal: false, showAddRecurring: false, showSearch: false,
            editingTxId: null, editingLoan: null, editingAccount: null, fundingGoal: null, transferingGoal: null, selectedCategory: null, withdrawingGoal: null, categoryTrend: null, categoryModalTab: 'overview',
            
            // Formularze
            withdrawData: { target_account_id: null, amount: '', archive_after: false },
            fundData: { source_account_id: null, target_savings_id: null, amount: '' },
            transferData: { target_goal_id: null, amount: '' },
            searchCriteria: { q: '', date_from: '', date_to: '', category_id: null, account_id: null, type: 'all', min_amount: '', max_amount: '' },
            searchResults: null, searchSummary: { income: 0, expense: 0, balance: 0, count: 0 },
            importAccountId: null, importData: null, importTargetAccountId: null,
            
            // Filtry
            filterStatus: 'all', filterAccount: '', filterUncategorizedOnly: false, isPlanned: false, newCategoryName: '', categorySearch: '',
            
            // Wykresy
            chartColors: ['#ef4444', '#f97316', '#eab308', '#84cc16', '#10b981', '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef'],
            selectedChartSegment: null,
            
            // Dane
            dashboard: { total_balance: 0, total_incl_goals_cash: 0, disposable_balance: 0, forecast_ror: 0, savings_realized: 0, savings_rate: 0, total_debt: 0, monthly_income_realized: 0, monthly_income_forecast: 0, monthly_expenses_realized: 0, monthly_expenses_forecast: 0, goals_monthly_need: 0, goals_total_saved: 0, recent_transactions: [], period_start: '', period_end: '' },
            accounts: [], categories: [],
            loansData: { loans: [], upcoming: [], total_monthly_payments: 0, period_start: '', period_end: '' },
            loanAlerts: {
                overdue: [],
                urgent: [],
                upcoming: [],
                total_overdue: 0,
                total_urgent: 0,
                total_upcoming: 0,
                has_alerts: false
            },
            showLoanAlerts: false,
            loanAlertsRecentlyDismissed: false,
            
            goals: [], overrides: [], recurringList: [], duePayments: [], learnedPatterns: [],
            security: { oldPassword: '', newPassword: '', newUsername: '', newUserPass: '', inviteLink: '', inviteExpires: '' },
            userRole: 'viewer',
            isSubmitting: false,
            detectCategoryTimer: null,
            detectCategorySeq: 0,

            // Scroll — powrót do edytowanej transakcji zamiast skoku na górę (patrz scrollToTx)
            pendingScrollTxId: null,
            savedScrollTop: null,

            // Szybkie przypisywanie kategorii (widok "Bez kategorii")
            assigningCategoryTx: null,
            assignCategoryId: null,
            applyToSimilarCategory: true,
            
            banking: {
                connected: false,
                sessionExpired: false,
                bankName: '',
                validUntil: '',
                lastSync: null,
                daysSinceSync: null,
                daysUntilExpiry: null,
                expiringSoon: false,
                syncsUsed: 0,
                nextSlotAvailableAt: null,
                dateFrom: new Date(new Date().setDate(new Date().getDate() - 30)).toISOString().split('T')[0],
                dateTo: new Date().toISOString().split('T')[0],
                importing: false,
                syncing: false,
                lastImportResult: '',
                previewTransactions: []
            },
            
            // Nowe obiekty
            newTx: { description: '', amount: '', type: 'expense', account_id: null, target_account_id: null, category_name: '', loan_id: null, date: new Date().toISOString().split('T')[0] },
            newLoan: { name: '', total_amount: '', remaining_amount: '', monthly_payment: '', next_payment_date: new Date().toISOString().split('T')[0] },
            newGoal: { name: '', target_amount: '', deadline: new Date().toISOString().split('T')[0], account_id: null },
            newRecurring: { name: '', amount: '', day_of_month: '', category_name: '', account_id: null },
            newOverride: { year: new Date().getFullYear(), month: new Date().getMonth() + 1, day: 25 }
        }
    },
    computed: {
        filteredLoans() { if (!this.loansData.loans) return []; return this.loansData.loans.filter(l => this.showPaidLoans || l.remaining > 0); },
        activeLoans() { if (!this.loansData.loans) return []; return this.loansData.loans.filter(l => l.remaining > 0); },
        savingsAccounts() { return this.accounts.filter(a => a.is_savings); },
        budgetRanking() {
                const ranking = {
                    ok: [],        // 0-80%
                    warning: [],   // 80-100%
                    exceeded: []   // >100%
                };
                
                this.groupedCategories.forEach(cat => {
                    if (cat.limit <= 0) return;  // Pomiń kategorie bez limitu
                    if (cat.total >= 0) return;  // Pomiń przychody
                    
                    const spent = Math.abs(cat.total);
                    const percent = (spent / cat.limit) * 100;
                    
                    const item = {
                        name: cat.name,
                        spent: spent,
                        limit: cat.limit,
                        percent: percent.toFixed(0),
                        remaining: cat.limit - spent
                    };
                    
                    if (percent > 100) {
                        ranking.exceeded.push(item);
                    } else if (percent >= 80) {
                        ranking.warning.push(item);
                    } else {
                        ranking.ok.push(item);
                    }
                });
                
                // Sortuj exceeded po największym przekroczeniu
                ranking.exceeded.sort((a, b) => b.percent - a.percent);
                
                return ranking;
            },
        
        
        filteredTransactions() {
            if (!this.dashboard.recent_transactions) return [];
            let txs = this.dashboard.recent_transactions;
            if (this.filterStatus !== 'all') txs = txs.filter(tx => tx.status === this.filterStatus);
            if (this.filterAccount && this.filterAccount !== '') {  // Zmień na !== ''
                const accountId = parseInt(this.filterAccount);
                if (!isNaN(accountId)) {  // Sprawdź czy to liczba
                    txs = txs.filter(tx => tx.account_id === accountId || tx.target_account_id === accountId);
                }
            }
            if (this.filterUncategorizedOnly) {
                txs = txs.filter(tx => tx.type !== 'transfer' && !tx.category_id);
            }
            return txs;
        },
        loanAlertsCount() {
                if (!this.loanAlerts) return 0;
                return (this.loanAlerts.overdue?.length || 0) +
                       (this.loanAlerts.urgent?.length || 0);
            },
        
        filteredCategories() {
            if (!this.categorySearch) return this.categories;
            const search = this.categorySearch.toLowerCase();
            return this.categories.filter(c => c.name.toLowerCase().includes(search));
        },
        groupedCategories() {
            if (!this.filteredTransactions) return [];
            const groups = {};
            this.filteredTransactions.forEach(tx => {
                if (tx.type === 'transfer') return;
                const catName = (!tx.category || tx.category === '-') ? 'Bez kategorii' : tx.category;
                if (!groups[catName]) {
                    const catObj = this.categories.find(c => c.name === catName);
                    groups[catName] = {
                        name: catName,
                        total: 0,
                        count: 0,
                        transactions: [],
                        limit: catObj ? parseFloat(catObj.monthly_limit) : 0,
                        id: catObj ? catObj.id : null,
                        icon_name: catObj ? (catObj.icon_name || 'tag') : 'tag',
                        color: catObj ? (catObj.color || '#94a3b8') : '#94a3b8'
                    };
                }
                const val = tx.type === 'expense' ? -tx.amount : tx.amount;
                groups[catName].total += val;
                groups[catName].count++;
                groups[catName].transactions.push(tx);
            });
            return Object.values(groups).sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
        },
        expenseCategories() {
            const totalExp = Math.abs(this.dashboard.monthly_expenses_realized) || 1;
            return this.groupedCategories.filter(c => c.total < 0).map(c => ({ ...c, percent: ((Math.abs(c.total) / totalExp) * 100).toFixed(1) }));
        },
        isSourceROR() {
            if (!this.fundData.source_account_id) return false;
            const acc = this.accounts.find(a => a.id === this.fundData.source_account_id);
            return acc && !acc.is_savings;
        }
    },
    methods: {
        formatMoney: Utils.formatMoney,
        formatDateShort: Utils.formatDateShort,
        
        notify(type, message) {
            const id = Date.now();
            this.toasts.push({
                id,
                type,
                title: type==='success'?'Sukces':(type==='error'?'Błąd':'Info'),
                message
            });
            setTimeout(() => {
                this.toasts = this.toasts.filter(t => t.id !== id);
            }, 4000);
        },
        
        removeToast(id) {
            this.toasts = this.toasts.filter(t => t.id !== id);
        },
        
        async addLoanPaymentsToPlanned(payments) {
            console.log('➕ addLoanPaymentsToPlanned wywołane dla:', payments);
            console.log('📊 recent_transactions:', this.dashboard.recent_transactions);
            let added = 0;
            let skipped = 0;
            
            for (const pay of payments) {
                try {
                    // Sprawdź czy już nie ma w recent_transactions (dashboard)
                    const exists = this.dashboard.recent_transactions?.find(tx =>
                        tx.loan_id === pay.loan_id &&
                        tx.status === 'planowana'
                    );
                    
                    if (exists) {
                        console.log(`Pominięto: ${pay.name} - już istnieje`);
                        skipped++;
                        continue;
                    }
                    
                    const txData = {
                        description: `Rata: ${pay.name}`,
                        amount: pay.amount,
                        type: 'expense',
                        account_id: this.accounts[0]?.id || 1,
                        date: pay.date,
                        status: 'planowana',
                        loan_id: pay.loan_id,
                        category_name: pay.name.toLowerCase().includes('hipote') ? 'Kredyt hipoteczny' : 'Spłata zobowiązań'
                    };
                    
                    await API.transactions.create(txData);
                    added++;
                } catch (e) {
                    console.error('Błąd dodawania płatności:', e);
                }
            }
            // Ustaw flagę "recently dismissed"
            this.loanAlertsRecentlyDismissed = true;
            
            // KLUCZOWA ZMIANA: Zamknij modal PRZED refetch
            this.showLoanAlerts = false;
            
            // Wyczyść alerty lokalnie
               this.loanAlerts = {
                   overdue: [],
                   urgent: [],
                   upcoming: [],
                   total_overdue: 0,
                   total_urgent: 0,
                   total_upcoming: 0,
                   has_alerts: false
               };
               
               // Komunikat
               if (added > 0 && skipped === 0) {
                   this.notify('success', `Dodano ${added} płatności do planowanych`);
               } else if (added > 0 && skipped > 0) {
                   this.notify('success', `Dodano ${added}, pominięto ${skipped}`);
               } else if (skipped > 0) {
                   this.notify('info', `Płatności już są w planowanych`);
               }
               
               // Refetch (modal się nie pojawi bo flaga "recently dismissed")
               this.fetchData();
               this.fetchLoans();
               
               // Zresetuj flagę po 2 sekundach
               setTimeout(() => {
                   this.loanAlertsRecentlyDismissed = false;
               }, 2000);
           },

            
        dismissLoanAlertsUntilTomorrow() {
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            localStorage.setItem('loan_alerts_dismissed_until', tomorrow.toISOString().split('T')[0]);
            
            // Ustaw flagę
            this.loanAlertsRecentlyDismissed = true;
            
            this.showLoanAlerts = false;
            
            // Wyczyść alerty lokalnie
            this.loanAlerts = {
                overdue: [],
                urgent: [],
                upcoming: [],
                total_overdue: 0,
                total_urgent: 0,
                total_upcoming: 0,
                has_alerts: false
            };
            
            this.notify('info', 'Przypomnę jutro');
            
            // Zresetuj flagę po 2 sekundach
            setTimeout(() => {
                this.loanAlertsRecentlyDismissed = false;
            }, 2000);
        },
        
        
        async login(username, password) {
            try {
                const data = await API.auth.login(username, password);
                API.setToken(data.access_token);
                this.isLoggedIn = true;
                // Pobierz rolę usera
                this.userRole = data.role || 'admin';
                this.refreshAllData();
                this.notify('success', 'Zalogowano');
            } catch (e) {
                const errorMsg = e.message || "Błąd logowania";
                this.notify('error', errorMsg);
            }
        },
        
        logout() {
            API.logout();
            this.isLoggedIn = false;
            
            // Reset wrażliwych danych
            this.dashboard = {
                total_balance: 0,
                total_incl_goals_cash: 0,
                disposable_balance: 0,
                forecast_ror: 0,
                savings_realized: 0,
                savings_rate: 0,
                total_debt: 0,
                monthly_income_realized: 0,
                monthly_income_forecast: 0,
                monthly_expenses_realized: 0,
                monthly_expenses_forecast: 0,
                goals_monthly_need: 0,
                goals_total_saved: 0,
                recent_transactions: [],
                period_start: '',
                period_end: ''
            };
            this.accounts = [];
            this.categories = [];
            this.goals = [];
            this.loansData = { loans: [], upcoming: [] };
            this.recurringList = [];
            this.duePayments = [];
            this.searchResults = null;
            this.searchSummary = { income: 0, expense: 0, balance: 0, count: 0 };
            this.importData = null;
            
            this.notify('info', 'Wylogowano');
        },
        
        async refreshAllData() {
            const tasks = [
                this.fetchData(),
                this.fetchAccounts(),
                this.fetchLoans(),
                this.fetchGoals(),
                this.fetchCategories(),
                this.fetchOverrides(),
                this.fetchRecurring(),
                this.checkDuePayments()
            ];
            if (this.userRole === 'admin') {
                tasks.push(this.loadBankingStatus());
            }
            await Promise.allSettled(tasks);
        },
        async fetchData() { if (!this.isLoggedIn) return; try { this.dashboard = await API.finance.getDashboard(this.periodOffset); if (this.accounts.length > 0 && !this.newTx.account_id) this.newTx.account_id = this.accounts[0].id; if (this.viewMode === 'chart') this.renderChart(); } catch (e) { console.error(e); } },
        async fetchAccounts() { if(this.isLoggedIn) this.accounts = await API.accounts.getAll(); },
        async fetchLoans() {
            console.log('🔄 fetchLoans() wywołane');
            if (!this.isLoggedIn) return;
            
            const data = await API.loans.getAll();
            this.loansData = {
                loans: data.loans,
                total_monthly_payments: data.total_monthly_payments || 0,
                period_start: data.period_start || '',
                period_end: data.period_end || ''
            };
            
            // Zapisz alerty
            if (data.alerts) {
                this.loanAlerts = data.alerts;
                
                // Sprawdź localStorage - czy dismissed?
                const dismissedUntil = localStorage.getItem('loan_alerts_dismissed_until');
                const today = new Date().toISOString().split('T')[0];
                
                // NIE POKAZUJ jeśli:
                // 1. Właśnie zamknięto modal (recently dismissed)
                // 2. LUB localStorage mówi że dismissed do jutra
                if (this.loanAlertsRecentlyDismissed) {
                    console.log('Modal nie pojawi się - właśnie zamknięty');
                    return;
                }
                
                if (dismissedUntil && dismissedUntil >= today) {
                    console.log('Modal nie pojawi się - dismissed do jutra');
                    return;
                }
                
                // Pokaż tylko jeśli są PILNE (overdue lub urgent)
                if (data.alerts.has_alerts &&
                    (this.loanAlerts.overdue.length > 0 || this.loanAlerts.urgent.length > 0)) {
                    this.showLoanAlerts = true;
                }
            }
        },
        
        async fetchGoals() { if(this.isLoggedIn) this.goals = await API.goals.getAll(); },
        async fetchCategories() { if(this.isLoggedIn) this.categories = await API.categories.getAll(); },
        async fetchOverrides() { if(this.isLoggedIn) this.overrides = await API.settings.getOverrides(); },
        async fetchRecurring() { if(this.isLoggedIn) this.recurringList = await API.recurring.getAll(); },
        async checkDuePayments() { if(this.isLoggedIn) this.duePayments = await API.recurring.checkDue(); },

        async submitTransaction() {
            if (this.isSubmitting) return;
            if(!this.newTx.account_id) return this.notify('error', "Wybierz konto!");
            if(this.newTx.type === 'transfer' && !this.newTx.target_account_id) return this.notify('error', "Wybierz konto docelowe!");
            if(!this.newTx.description) return this.notify('error', "Opis jest wymagany!");
            const payload = { ...this.newTx, status: this.isPlanned ? 'planowana' : 'zrealizowana' };
            const wasEditingId = this.editingTxId;
            this.isSubmitting = true;
            try {
                if (wasEditingId) await API.transactions.update(wasEditingId, payload);
                else await API.transactions.create(payload);
                this.resetForm();
                this.currentTab = 'dashboard';
                await this.fetchData();
                this.fetchAccounts();
                this.notify('success', wasEditingId ? 'Zaktualizowano' : 'Dodano');
                if (wasEditingId) this.scrollToTx(wasEditingId);
            } catch(e) {
                this.notify('error', e.message || 'Błąd zapisu');
            } finally {
                this.isSubmitting = false;
            }
        },
        async realizeTx(tx) {
            if (this.isSubmitting) return;
            const catName = (tx.category && tx.category !== '-' && tx.category !== 'Transfer') ? tx.category : '';
            const payload = { description: tx.desc, amount: tx.amount, type: tx.type, account_id: tx.account_id, target_account_id: tx.target_account_id, category_name: catName, loan_id: tx.loan_id, date: tx.date.split('T')[0], status: 'zrealizowana' };
            this.isSubmitting = true;
            try {
                await API.transactions.update(tx.id, payload);
                await this.fetchData();
                this.fetchAccounts();
                this.notify('success', 'Zrealizowano');
                this.scrollToTx(tx.id);
            } catch(e) {
                this.notify('error', e.message || 'Błąd realizacji transakcji');
            } finally {
                this.isSubmitting = false;
            }
        },
        async deleteTx(id) {
            if(!confirm("Usunąć?")) return;
            try {
                await API.transactions.delete(id);
                this.fetchData();
                this.fetchAccounts();
                this.notify('info', 'Usunięto');
            } catch(e) {
                this.notify('error', e.message || 'Błąd usuwania');
            }
        },
        
        createTestAccount() {
            this.editingAccount = { id: null, name: '', type: 'bank', balance: 0, is_savings: false };
        },
        async deleteAccount(id) {
            if(!confirm("Usunąć?")) return;
            try {
                await API.accounts.delete(id);
                this.fetchAccounts();
                this.fetchData();
                this.notify('info', 'Usunięto');
            } catch(e) {
                this.notify('error', e.message || 'Błąd usuwania konta');
            }
        },
        editAccount(acc) {
            this.editingAccount = {
                id: acc.id,
                name: acc.name,
                type: acc.type || 'bank',
                balance: acc.balance,
                is_savings: !!acc.is_savings
            };
        },
        async submitAccount() {
            if (this.isSubmitting || !this.editingAccount) return;
            const name = (this.editingAccount.name || '').trim();
            if (!name) return this.notify('error', 'Podaj nazwę konta');
            const parsedBalance = parseFloat(this.editingAccount.balance);
            if (Number.isNaN(parsedBalance)) return this.notify('error', 'Nieprawidłowe saldo');
            const payload = {
                name,
                type: this.editingAccount.type || 'bank',
                balance: parsedBalance,
                is_savings: !!this.editingAccount.is_savings
            };
            this.isSubmitting = true;
            try {
                if (this.editingAccount.id) {
                    await API.accounts.update(this.editingAccount.id, payload);
                    this.notify('success', 'Zaktualizowano konto');
                } else {
                    await API.accounts.create(payload);
                    this.notify('success', 'Utworzono konto');
                }
                this.editingAccount = null;
                this.fetchAccounts();
                this.fetchData();
            } catch(e) {
                this.notify('error', e.message || 'Błąd zapisu konta');
            } finally {
                this.isSubmitting = false;
            }
        },

        async submitLoan() {
            if (this.isSubmitting) return;
            this.isSubmitting = true;
            try {
                await API.loans.create(this.newLoan);
                this.showAddLoan = false;
                this.fetchLoans();
                this.notify('success', 'Dodano');
            } catch(e) {
                this.notify('error', e.message || 'Błąd dodawania zobowiązania');
            } finally {
                this.isSubmitting = false;
            }
        },
        async updateLoan() {
            if (this.isSubmitting) return;
            this.isSubmitting = true;
            try {
                await API.loans.update(this.editingLoan.id, this.editingLoan);
                this.editingLoan = null;
                this.fetchLoans();
                this.notify('success', 'Zaktualizowano');
            } catch(e) {
                this.notify('error', e.message || 'Błąd aktualizacji zobowiązania');
            } finally {
                this.isSubmitting = false;
            }
        },
        
        async submitGoal() {
            if (this.isSubmitting) return;
            if (!this.newGoal.account_id) return this.notify('error', "Wybierz konto!");
            this.isSubmitting = true;
            try {
                await API.goals.create(this.newGoal);
                this.showAddGoal = false;
                this.fetchGoals();
                this.newGoal = { name: '', target_amount: '', deadline: new Date().toISOString().split('T')[0], account_id: null };
                this.notify('success', 'Utworzono');
            } catch(e) {
                this.notify('error', e.message || 'Błąd tworzenia celu');
            } finally {
                this.isSubmitting = false;
            }
        },
        async deleteGoal(id) {
            if(!confirm("Czy na pewno chcesz usunąć ten cel? Środki zostaną odblokowane i będą widoczne jako dostępne na koncie.")) return;
            
            try {
                await API.goals.delete(id);
                this.notify('success', 'Cel usunięty, środki zostały odblokowane');
                await this.fetchGoals();
                await this.fetchAccounts();
                await this.fetchData();
            } catch (e) {
                this.notify('error', e.message || 'Nie udało się usunąć celu');
                console.error("Błąd usuwania celu:", e);
            }
        },
        async submitFundGoal() {
            if (this.isSubmitting) return;
            this.isSubmitting = true;
            try {
                await API.goals.fund(this.fundingGoal.id, this.fundData);
                this.fundingGoal = null;
                this.fetchGoals();
                this.fetchAccounts();
                this.notify('success', 'Zasilono');
            } catch(e) {
                this.notify('error', e.message || 'Błąd zasilania celu');
            } finally {
                this.isSubmitting = false;
            }
        },
        async submitWithdrawGoal() {
            if (this.isSubmitting) return;
            if (!this.withdrawData.amount || !this.withdrawData.target_account_id) {
                return this.notify('error', "Wypełnij wszystkie pola");
            }
            if (parseFloat(this.withdrawData.amount) > parseFloat(this.withdrawingGoal.current_amount)) {
                return this.notify('error', "Kwota przekracza środki na celu!");
            }
            
            const archivedAfter = !!this.withdrawData.archive_after;
            this.isSubmitting = true;
            try {
                await API.goals.withdraw(this.withdrawingGoal.id, this.withdrawData);
                this.withdrawingGoal = null;
                this.withdrawData = { target_account_id: null, amount: '', archive_after: false };
                await this.fetchGoals();
                await this.fetchAccounts();
                this.notify('success', archivedAfter ?
                    'Wypłacono i zarchiwizowano cel' :
                    'Wypłacono środki z celu'
                );
            } catch(e) {
                this.notify('error', e.message || 'Błąd wypłaty z celu');
            } finally {
                this.isSubmitting = false;
            }
        },
        async submitTransferGoal() {
            if (this.isSubmitting) return;
            this.isSubmitting = true;
            try {
                await API.goals.transfer(this.transferingGoal.id, this.transferData);
                this.transferingGoal = null;
                this.fetchGoals();
                this.notify('success', 'Przeniesiono');
            } catch(e) {
                this.notify('error', e.message || 'Błąd przenoszenia środków');
            } finally {
                this.isSubmitting = false;
            }
        },
        
        // Archiwizacja celu:
        async archiveGoal(id) {
            if(!confirm("Archiwizować ten cel? Zniknie z głównej listy, ale zostanie w historii.")) return;
            
            try {
                const response = await API.goals.archive(id);
                if (response.ok) {
                    this.notify('success', 'Cel został zarchiwizowany');
                    await this.fetchGoals();
                    await this.fetchAccounts();
                }
            } catch(e) {
                this.notify('error', 'Błąd archiwizacji');
            }
        },

        // Pobierz archiwalne:
        async fetchArchivedGoals() {
            try {
                this.archivedGoals = await API.goals.getArchived();
            } catch(e) {
                console.error('Błąd pobierania archiwum:', e);
            }
        },

        // Toggle archiwum:
        async toggleArchivedGoals() {
            this.showArchivedGoals = !this.showArchivedGoals;
            if (this.showArchivedGoals) {
                await this.fetchArchivedGoals();
            }
        },
        
        editRecurring(rec) {
            console.log('🔧 editRecurring wywołane:', rec);
            
            // Ustaw POLA reactive object (nie nadpisuj całego obiektu):
            this.newRecurring.name = rec.name;
            this.newRecurring.amount = rec.amount;
            this.newRecurring.day_of_month = rec.day_of_month;
            this.newRecurring.category_name = rec.category ? rec.category.name : '';
            this.newRecurring.account_id = rec.account_id;
            
            console.log('✅ newRecurring po ustawieniu:', this.newRecurring);
            
            // Zapisz ID (flaga że to edycja, nie nowe):
            this.editingRecurring = { id: rec.id };
            
            // Otwórz formularz:
            this.showAddRecurring = true;
        },

        editGoal(goal) {
            this.editingGoal = { ...goal }; // Kopiujemy dane celu do edycji
            // deadline musimy sformatować do YYYY-MM-DD dla inputa date
            if (this.editingGoal.deadline) {
                this.editingGoal.deadline = this.editingGoal.deadline.split('T')[0];
            }
        },

        async submitUpdateGoal() {
            try {
                const response = await API.goals.update(this.editingGoal.id, {
                    name: this.editingGoal.name,
                    target_amount: parseFloat(this.editingGoal.target_amount),
                    deadline: this.editingGoal.deadline,
                    account_id: this.editingGoal.account_id
                });
                
                if (response.ok) {
                    this.notify('success', 'Cel zaktualizowany');
                    this.editingGoal = null;
                    await this.fetchGoals();
                }
            } catch (e) {
                this.notify('error', 'Błąd aktualizacji celu');
            }
        },
        
        
        
        async submitRecurring() {
            if (this.isSubmitting) return;
            this.isSubmitting = true;
            try {
                if (this.editingRecurring && this.editingRecurring.id) {
                    await API.recurring.update(this.editingRecurring.id, this.newRecurring);
                    this.notify('success', 'Zaktualizowano');
                } else {
                    await API.recurring.create(this.newRecurring);
                    this.notify('success', 'Dodano');
                }
                this.editingRecurring = null;
                this.showAddRecurring = false;
                this.fetchRecurring();
            } catch(e) {
                this.notify('error', e.message || 'Błąd zapisu płatności cyklicznej');
            } finally {
                this.isSubmitting = false;
            }
        },
        async deleteRecurring(id) {
            if(!confirm("Usunąć?")) return;
            try {
                await API.recurring.delete(id);
                this.fetchRecurring();
                this.notify('info', 'Usunięto');
            } catch(e) {
                this.notify('error', e.message || 'Błąd usuwania');
            }
        },
        async processRecurring(pay) {
            const paymentDate = pay.payment_date || new Date().toISOString().split('T')[0];
            try {
                await API.recurring.process(pay.id, paymentDate);
                this.duePayments = this.duePayments.filter(p => p.id !== pay.id);
                this.fetchData();
                this.fetchAccounts();
                this.notify('success', 'Zaksięgowano');
            } catch(e) {
                this.notify('error', e.message || 'Błąd księgowania');
            }
        },
        async skipRecurring(pay) {
            if(!confirm("Pominąć?")) return;
            try {
                await API.recurring.skip(pay.id);
                this.duePayments = this.duePayments.filter(p => p.id !== pay.id);
                this.notify('info', 'Pominięto');
            } catch(e) {
                this.notify('error', e.message || 'Błąd pomijania');
            }
        },

        async addCategory(catData) {
            if(!catData.name) return;
            try {
                await API.categories.create(catData);
                this.fetchCategories();
                this.notify('success', 'Dodano kategorię');
            } catch(e) {
                this.notify('error', e.message || 'Błąd dodawania kategorii');
            }
        },
        async deleteCategory(id) {
            if(!confirm("Usunąć?")) return;
            try {
                await API.categories.delete(id);
                this.fetchCategories();
                this.notify('info', 'Usunięto');
            } catch(e) {
                this.notify('error', e.message || 'Błąd usuwania kategorii');
            }
        },
        async updateCategoryLimit(cat) {
            if (!cat.id) return;
            const fullCat = this.categories.find(c => c.id === cat.id);
            try {
                await API.categories.update(cat.id, {
                    name: cat.name,
                    monthly_limit: parseFloat(cat.limit || 0),
                    icon: cat.icon_name || fullCat?.icon_name || 'tag',
                    color: cat.color || fullCat?.color || '#94a3b8'
                });
                this.fetchCategories();
                this.notify('success', "Zapisano");
            } catch(e) {
                this.notify('error', e.message || 'Błąd zapisu limitu');
            }
        },
        async updateCategory(cat) {
            if (!cat.id) return;
            try {
                await API.categories.update(cat.id, {
                    name: cat.name,
                    monthly_limit: parseFloat(cat.limit || 0),
                    icon: cat.icon_name,
                    color: cat.color
                });
                this.fetchCategories();
                this.notify('success', "Zaktualizowano kategorię");
            } catch(e) {
                this.notify('error', e.message || 'Błąd aktualizacji kategorii');
            }
        },

        async addOverride() {
            try {
                await API.settings.addOverride(this.newOverride);
                this.fetchOverrides();
                this.notify('success', 'Dodano');
            } catch(e) {
                this.notify('error', e.message || 'Błąd dodawania daty wypłaty');
            }
        },
        async deleteOverride(id) {
            if(!confirm("Usunąć?")) return;
            try {
                await API.settings.deleteOverride(id);
                this.fetchOverrides();
                this.notify('info', 'Usunięto');
            } catch(e) {
                this.notify('error', e.message || 'Błąd usuwania');
            }
        },
        async changePassword() {
            if(!this.security.oldPassword || !this.security.newPassword) return this.notify('error', "Wpisz hasła");
            try {
                await API.auth.changePassword(this.security.oldPassword, this.security.newPassword);
                this.notify('success', "Zmieniono");
                this.security.oldPassword = '';
                this.security.newPassword = '';
            } catch(e) {
                this.notify('error', e.message || "Błąd zmiany hasła");
            }
        },
        async registerUser() {
            try {
                const result = await API.auth.generateInvite();
                this.security.inviteLink = `${window.location.origin}/register?token=${result.token}`;
                this.security.inviteExpires = result.expires_at;
                this.notify('success', "Link zaproszenia wygenerowany!");
            } catch(e) {
                this.notify('error', e.message || "Błąd generowania zaproszenia");
            }
        },
        
        async loadBankingStatus() {
            try {
                const data = await API.banking.getStatus();
                this.banking.connected = data.connected;
                this.banking.sessionExpired = !!data.session_expired;
                this.banking.bankName = data.bank_name;
                this.banking.validUntil = data.valid_until;
                this.banking.lastSync = data.last_sync;
                this.banking.syncsUsed = data.syncs_used_today || 0;
                this.banking.nextSlotAvailableAt = data.next_slot_available_at || null;
                this.banking.daysUntilExpiry = data.days_until_expiry ?? null;
                this.banking.expiringSoon = !!data.expiring_soon;
                // Świeżość danych: ile dni od ostatniego UDANEGO importu.
                // Liczone niezależnie od "connected" — żeby baner "dane nieaktualne"
                // zadziałał też, gdy sesja wygasła (last_sync jest wtedy "zamrożony").
                if (data.last_sync) {
                    const lastSyncDate = new Date(data.last_sync.replace(' ', 'T'));
                    const diffMs = Date.now() - lastSyncDate.getTime();
                    this.banking.daysSinceSync = Math.floor(diffMs / 86400000);
                } else {
                    this.banking.daysSinceSync = null;
                }
            } catch(e) {
                console.log('Banking status error:', e);
            }
        },

        async bankingConnect() {
            try {
                const data = await API.banking.connect('ING Bank Śląski');
                window.location.href = data.auth_url;
            } catch(e) {
                this.notify('error', 'Błąd połączenia z bankiem');
            }
        },

        async bankingSync() {
            this.banking.syncing = true;
            try {
                const data = await API.banking.sync();
                console.log('Banking sync response:', data);
                this.banking.syncsUsed = data.syncs_used_today ?? 0;
                this.banking.nextSlotAvailableAt = data.next_slot_available_at || null;
                this.banking.previewTransactions = data.preview || [];
                this.notify('success', `Pobrano ${data.transactions_count || 0} transakcji (podgląd)`);
            } catch(e) {
                this.notify('error', e.message || 'Błąd synchronizacji');
            } finally {
                this.banking.syncing = false;
            }
        },

        async bankingImport(dateFrom, dateTo) {
            this.banking.importing = true;
            this.banking.lastImportResult = '';
            try {
                const data = await API.banking.import(dateFrom, dateTo);
                this.banking.nextSlotAvailableAt = data.next_slot_available_at || null;
                const recSuffix = data.recurring_matched > 0 ? `, odhaczono cyklicznych: ${data.recurring_matched}` : '';
                this.banking.lastImportResult = `✅ Zaimportowano: ${data.imported}, pominięto: ${data.skipped}${recSuffix}`;
                if (data.complete === false) {
                    this.notify('info', `Import częściowy: zaimportowano ${data.imported} transakcji. Bank przerwał wysyłkę danych w trakcie importu — reszta zostanie dociągnięta przy kolejnym imporcie (ręcznym lub automatycznym o 6:00).`);
                } else {
                    this.notify('success', `Zaimportowano ${data.imported} transakcji${recSuffix}!`);
                }
                await this.refreshAllData();
            } catch(e) {
                this.notify('error', e.message || 'Błąd importu');
            } finally {
                this.banking.importing = false;
            }
        },

        async fetchLearnedPatterns() {
            try {
                this.learnedPatterns = await API.categories.getPatterns();
            } catch(e) {
                this.notify('error', e.message || 'Błąd pobierania reguł kategoryzacji');
            }
        },

        async deleteLearnedPattern(id) {
            try {
                await API.categories.deletePattern(id);
                this.learnedPatterns = this.learnedPatterns.filter(p => p.id !== id);
                this.notify('info', 'Usunięto regułę kategoryzacji');
            } catch(e) {
                this.notify('error', e.message || 'Błąd usuwania reguły');
            }
        },

        openSearch() {
            this.showSearch = true;
            const now = new Date();
            const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
            this.searchCriteria.date_from = firstDay.toISOString().split('T')[0];
            this.searchCriteria.date_to = now.toISOString().split('T')[0];
            this.searchResults = null;
        },
        closeSearch() { this.showSearch = false; this.searchResults = null; },
        applyDatePreset(months) {
            const end = new Date();
            const start = new Date();
            start.setMonth(start.getMonth() - months);
            this.searchCriteria.date_to = end.toISOString().split('T')[0];
            this.searchCriteria.date_from = start.toISOString().split('T')[0];
            this.performSearch();
        },
        performSearch() {
            const params = new URLSearchParams();
            if(this.searchCriteria.q) params.append('q', this.searchCriteria.q);
            if(this.searchCriteria.date_from) params.append('date_from', this.searchCriteria.date_from);
            if(this.searchCriteria.date_to) params.append('date_to', this.searchCriteria.date_to);
            // 'none' to specjalna wartość sentinel (opcja "🏷️ Bez kategorii" w selekcie
            // lub kliknięcie odznaki na dashboardzie) — zamieniana na osobny parametr
            // uncategorized, bo to NIE jest realne id kategorii.
            if (this.searchCriteria.category_id === 'none') {
                params.append('uncategorized', 'true');
            } else if (this.searchCriteria.category_id) {
                params.append('category_id', this.searchCriteria.category_id);
            }
            if(this.searchCriteria.account_id) params.append('account_id', this.searchCriteria.account_id);
            if(this.searchCriteria.type && this.searchCriteria.type !== 'all') params.append('type', this.searchCriteria.type);
            if(this.searchCriteria.min_amount) params.append('min_amount', this.searchCriteria.min_amount);
            if(this.searchCriteria.max_amount) params.append('max_amount', this.searchCriteria.max_amount);

            API.transactions.search(params.toString()).then(data => {
                this.searchResults = data.transactions;
                this.searchSummary = data.summary;
            });
        },
        clearSearchFilters() {
            this.searchCriteria = { q: '', date_from: '', date_to: '', category_id: null, account_id: null, type: 'all', min_amount: '', max_amount: '' };
            this.searchResults = null;
        },
        openUncategorizedSearch() {
            this.searchCriteria = { q: '', date_from: '', date_to: '', category_id: 'none', account_id: null, type: 'all', min_amount: '', max_amount: '' };
            this.showSearch = true;
            this.searchResults = null;
            this.performSearch();
        },
        openAssignCategory(tx) {
            this.assigningCategoryTx = tx;
            this.assignCategoryId = null;
            this.applyToSimilarCategory = true;
        },
        async submitAssignCategory() {
            if (!this.assignCategoryId || !this.assigningCategoryTx) return;
            try {
                const data = await API.transactions.assignCategory(
                    this.assigningCategoryTx.id, this.assignCategoryId, this.applyToSimilarCategory
                );
                this.assigningCategoryTx = null;
                await this.fetchData();
                if (this.searchResults !== null) this.performSearch();
                this.notify('success', data.updated_count > 1
                    ? `Przypisano kategorię do ${data.updated_count} transakcji`
                    : 'Przypisano kategorię');
            } catch(e) {
                this.notify('error', e.message || 'Błąd przypisania kategorii');
            }
        },

        triggerImport(accountId) { this.importTargetAccountId = accountId; const input = document.createElement('input'); input.type = 'file'; input.accept = '.csv'; input.onchange = e => { if (e.target.files.length > 0) this.processImportFile(e.target.files[0]); }; input.click(); },
        async processImportFile(file) { try { const res = await API.importCSV.preview(file); if (!res.ok) throw new Error("Błąd"); const data = await res.json(); if (data.length === 0) return this.notify('error', "Brak danych"); this.importData = data.map(tx => ({...tx, ignore: false})); } catch (e) { this.notify('error', "Błąd importu"); } },
        async submitImport() {
            if (!this.importData || !this.importTargetAccountId) return;
            const toImport = this.importData.filter(tx => !tx.ignore);
            if (toImport.length === 0) return this.notify('error', 'Zaznacz przynajmniej jedną transakcję');
            const missingCat = toImport.find(tx => !tx.category_id);
            if (missingCat) return this.notify('error', `Transakcja "${missingCat.description}" nie ma kategorii`);
            
            try {
                const response = await API.importCSV.confirm(this.importTargetAccountId, toImport);
               
                if (!response.ok) {
                            throw new Error('Błąd API');
                        }
                const data = await response.json();
             
                
                const imported = data.imported || 0;
                const skipped = data.skipped || 0;
                
                // Inteligentny komunikat
                let message = '';
                if (imported > 0 && skipped === 0) {
                    message = `✅ Zaimportowano ${imported} transakcji`;
                } else if (imported > 0 && skipped > 0) {
                    message = `✅ Zaimportowano ${imported}, pominięto ${skipped} duplikatów`;
                } else if (imported === 0 && skipped > 0) {
                    message = `ℹ️ Wszystkie transakcje już istnieją (pominięto ${skipped})`;
                } else {
                    message = 'Brak transakcji do zaimportowania';
                }
                
                this.notify('success', message);
                this.importData = null;
                this.importTargetAccountId = null;
                this.fetchData();
                this.fetchAccounts();
            } catch (e) {
              
                this.notify('error', "Błąd zapisu: " + (e.message || 'Nieznany błąd'));
            }
        },

        changePeriod(delta) {
            this.transitionName = delta > 0 ? 'slide-next' : 'slide-prev';
            this.periodOffset += delta;
            this.selectedChartSegment = null;
            this.fetchData();
        },
        
        async openCategoryDetails(cat) {
            this.selectedCategory = cat;
            this.categoryTrend = null;
            if (!cat || !cat.id) {
                this.categoryModalTab = 'transactions';
                return;
            }
            this.categoryModalTab = 'overview';  // Zawsze zaczynaj od overview
            
            // Pobierz trend dla tej kategorii
            try {
                this.categoryTrend = await API.categories.getTrend(cat.id);
            } catch (e) {
                console.error('Błąd pobierania trendu:', e);
                this.categoryTrend = null;
            }
        },
        editTxFromModal(tx) {
            if (this.userRole !== 'admin') return;
            this.selectedCategory = null;
            this.editTx(tx);
        },
        async realizeTxFromModal(tx) { await this.realizeTx(tx); this.selectedCategory = null; },
        copyTx(tx) {
            const catName = (tx.category && tx.category !== '-' && tx.category !== 'Transfer') ? tx.category : '';
            this.newTx = { description: tx.desc, amount: tx.amount, type: tx.type, account_id: tx.account_id, target_account_id: tx.target_account_id, category_name: catName, loan_id: tx.loan_id, date: new Date().toISOString().split('T')[0] };
            this.isPlanned = false; this.editingTxId = null; this.currentTab = 'add'; this.selectedCategory = null;
            this.scrollContainerToTop();
            this.notify('info', 'Skopiowano');
        },
        handleLoanChange() {
            if (this.newTx.loan_id) {
                const loan = this.activeLoans.find(l => l.id === this.newTx.loan_id);
                // Jeśli nazwa kredytu zawiera "hipote", ustaw kategorię Hipoteczny
                if (loan && loan.name.toLowerCase().includes('hipote')) {
                    this.newTx.category_name = 'Kredyt hipoteczny';
                } else {
                    this.newTx.category_name = 'Spłata zobowiązań';
                }
            } else {
                this.newTx.category_name = '';
            }
        },
        detectCategory() {
            if (this.editingTxId) return;
            if (this.detectCategoryTimer) clearTimeout(this.detectCategoryTimer);

            const desc = (this.newTx.description || '').trim().toLowerCase();
            if (desc.length < 3) return;

            const seq = ++this.detectCategorySeq;
            const txType = this.newTx.type;
            this.detectCategoryTimer = setTimeout(() => {
                const params = new URLSearchParams({ q: desc, type: txType }).toString();
                API.transactions.search(params)
                    .then(data => {
                        if (seq !== this.detectCategorySeq) return;
                        if (data.transactions && data.transactions.length > 0) {
                            const match = data.transactions.find(tx =>
                                tx.category &&
                                tx.category !== '-' &&
                                tx.category !== 'Transfer'
                            );
                            if (match) {
                                this.newTx.category_name = match.category;
                            }
                        }
                    })
                    .catch(e => console.error('Błąd search:', e));
            }, 350);
        },
        editTx(tx) {
            // Zapamiętaj gdzie byliśmy, żeby po zapisie/anulowaniu wrócić dokładnie
            // do tej transakcji zamiast skakać na górę dashboardu (patrz scrollToTx).
            this.pendingScrollTxId = tx.id;
            const container = this.$refs.scrollContainer;
            this.savedScrollTop = container ? container.scrollTop : 0;

            this.editingTxId = tx.id;
            this.isPlanned = (tx.status === 'planowana');
            const catName = (tx.category_name && tx.category_name !== '-' && tx.category_name !== 'Transfer') ? tx.category_name : '';
            this.newTx = { description: tx.desc, amount: tx.amount, type: tx.type, account_id: tx.account_id, category_name: catName, loan_id: tx.loan_id, date: tx.date.split('T')[0], target_account_id: tx.target_account_id };
            this.currentTab = 'add';
            this.scrollContainerToTop();
        },
        cancelEdit() {
            const txId = this.pendingScrollTxId;
            this.resetForm();
            this.currentTab = 'dashboard';
            this.scrollToTx(txId);
        },
        resetForm() { this.editingTxId = null; this.isPlanned = false; this.showCategorySelector = false; this.newTx = { description: '', amount: '', type: 'expense', account_id: this.accounts[0]?.id, target_account_id: null, category_name: '', loan_id: null, date: new Date().toISOString().split('T')[0] }; },
        openAddTab() { this.resetForm(); this.currentTab = 'add'; this.scrollContainerToTop(); },
        scrollContainerToTop() {
            this.$nextTick(() => {
                if (this.$refs.scrollContainer) this.$refs.scrollContainer.scrollTop = 0;
            });
        },
        async scrollToTx(txId) {
            await this.$nextTick();
            const container = this.$refs.scrollContainer;
            if (!container) return;
            const el = txId ? document.getElementById('tx-' + txId) : null;
            if (el) {
                // Wyśrodkuj edytowaną transakcję w widocznym obszarze, zamiast
                // tylko "scrollIntoView" (które potrafi przykleić ją do samej
                // krawędzi i zasłonić dolną nawigacją).
                const containerRect = container.getBoundingClientRect();
                const elRect = el.getBoundingClientRect();
                const offset = elRect.top - containerRect.top - (containerRect.height / 2) + (elRect.height / 2);
                container.scrollTop += offset;
            } else if (this.savedScrollTop !== null) {
                // Transakcja wypadła z aktualnie widocznej listy (np. zmiana
                // daty przesunęła ją poza okres/filtr) — wróć tam, gdzie było.
                container.scrollTop = this.savedScrollTop;
            }
            this.pendingScrollTxId = null;
            this.savedScrollTop = null;
        },
        editLoan(loan) { this.editingLoan = { ...loan, total_amount: loan.total, remaining_amount: loan.remaining, monthly_payment: loan.monthly, next_payment_date: loan.next_date }; },
        openFundGoal(goal) { this.fundingGoal = goal; const defaultSource = this.accounts[0]?.id; const defaultTarget = this.savingsAccounts[0]?.id; this.fundData = { source_account_id: defaultSource, target_savings_id: defaultTarget, amount: '' }; },
        openTransferGoal(goal) { this.transferingGoal = goal; this.transferData = { target_goal_id: null, amount: '' }; },
        openWithdrawGoal(goal) { this.withdrawingGoal = goal; const defaultTarget = this.accounts.find(a => !a.is_savings) || this.accounts[0]; this.withdrawData = { target_account_id: defaultTarget ? defaultTarget.id : null, amount: '', archive_after: false }; },

        async renderChart() {
            const ctxTrend = document.getElementById('trendChart');
            if (ctxTrend) { const trendData = await API.finance.getTrend(); Charts.renderTrendChart(ctxTrend, trendData); }
            const ctxDoughnut = document.getElementById('expenseDoughnut');
            if (ctxDoughnut) { Charts.renderDoughnutChart(ctxDoughnut, this.expenseCategories, this.chartColors, (segment) => { this.selectedChartSegment = segment; }); }
        }
    },
    async mounted() {
        API.setOnUnauthorized(() => {
            if (this.isLoggedIn) {
                this.isLoggedIn = false;
                this.notify('error', 'Sesja wygasła — zaloguj się ponownie');
            }
        });
        if (this.isLoggedIn) {
            try {
                const me = await API.auth.getMe();
                if (me && me.role) this.userRole = me.role;
                await this.refreshAllData();
            } catch (e) {
                console.error('Błąd inicjalizacji sesji:', e);
            }
        }
    }
}).mount('#app');
