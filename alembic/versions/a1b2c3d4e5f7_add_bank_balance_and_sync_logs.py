"""add_bank_balance_and_sync_logs

Revision ID: a1b2c3d4e5f7
Revises: f3a5b7c9d1e2
Create Date: 2026-12-23

Dodaje:
1. accounts.bank_booked_balance i accounts.bank_balance_updated_at — kontrola
   zgodności salda aplikacji z saldem księgowym ING (ITBD).
2. Tabela bank_sync_logs — realne śledzenie 24-godzinnego kroczącego okna
   limitu zapytań PSD2 do ING (4 wywołania / 24h) z godziną zwolnienia slotu.
"""
from alembic import op
import sqlalchemy as sa

revision = 'a1b2c3d4e5f7'
down_revision = 'f3a5b7c9d1e2'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('accounts', sa.Column('bank_booked_balance', sa.DECIMAL(10, 2), nullable=True))
    op.add_column('accounts', sa.Column('bank_balance_updated_at', sa.DateTime(), nullable=True))
    op.create_table(
        'bank_sync_logs',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id'), nullable=False),
        sa.Column('action', sa.String(length=20), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
    )
    op.create_index('ix_bank_sync_logs_user_id', 'bank_sync_logs', ['user_id'])
    op.create_index('ix_bank_sync_logs_created_at', 'bank_sync_logs', ['created_at'])


def downgrade():
    op.drop_index('ix_bank_sync_logs_created_at', table_name='bank_sync_logs')
    op.drop_index('ix_bank_sync_logs_user_id', table_name='bank_sync_logs')
    op.drop_table('bank_sync_logs')
    op.drop_column('accounts', 'bank_balance_updated_at')
    op.drop_column('accounts', 'bank_booked_balance')
