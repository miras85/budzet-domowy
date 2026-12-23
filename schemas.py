from pydantic import BaseModel, Field, model_validator
from typing import Optional, List
from datetime import date

# --- DTO (Data Transfer Objects) ---

class UserCreate(BaseModel):
    username: str
    password: str

class PasswordChange(BaseModel):
    old_password: str
    new_password: str

class TransactionCreate(BaseModel):
    amount: float = Field(..., gt=0)
    description: str
    date: date
    type: str
    account_id: int
    target_account_id: Optional[int] = None
    category_name: Optional[str] = None
    loan_id: Optional[int] = None
    status: str = "zrealizowana"

class CategoryAssign(BaseModel):
    category_id: int
    apply_to_similar: bool = False

class AccountUpdate(BaseModel):
    name: str
    type: str
    balance: float
    is_savings: bool = False

class LoanCreate(BaseModel):
    name: str
    total_amount: float = Field(..., gt=0)
    remaining_amount: float = Field(..., ge=0)
    monthly_payment: float = Field(..., gt=0)
    next_payment_date: date

class LoanUpdate(BaseModel):
    name: str
    total_amount: float = Field(..., gt=0)
    remaining_amount: float = Field(..., ge=0)
    monthly_payment: float = Field(..., gt=0)
    next_payment_date: date

class PaydayOverrideCreate(BaseModel):
    year: int = Field(..., ge=2000, le=2100)
    month: int = Field(..., ge=1, le=12)
    day: int = Field(..., ge=1, le=31)

    @model_validator(mode="after")
    def validate_calendar_date(self):
        try:
            date(self.year, self.month, self.day)
        except ValueError:
            raise ValueError(f"Nieprawidłowa data w kalendarzu: {self.year}-{self.month:02d}-{self.day:02d}")
        return self

class CategoryCreate(BaseModel):
    name: str
    monthly_limit: float = Field(0.0, ge=0)
    icon: str = "tag"       # Domyślna ikona
    color: str = "#94a3b8"  # Domyślny kolor
    
class RecurringCreate(BaseModel):
    name: str
    amount: float = Field(..., gt=0)
    day_of_month: int = Field(..., ge=1, le=31)
    category_name: str
    account_id: int

class RecurringExecute(BaseModel):
    date: date

class GoalCreate(BaseModel):
    name: str
    target_amount: float = Field(..., gt=0)
    deadline: date
    account_id: int

class GoalFund(BaseModel):
    amount: float = Field(..., gt=0)
    source_account_id: int
    target_savings_id: Optional[int] = None

class GoalTransfer(BaseModel):
    amount: float = Field(..., gt=0)
    target_goal_id: int
    
class GoalWithdraw(BaseModel):
    amount: float = Field(..., gt=0)
    target_account_id: int
    archive_after: bool = False  # NOWE - domyślnie False
    
class GoalUpdate(BaseModel):
    name: str
    target_amount: float = Field(..., gt=0)
    deadline: date
    account_id: int

# --- IMPORT CSV ---
class TransactionImport(BaseModel):
    date: date
    description: str
    amount: float = Field(..., gt=0)
    type: str
    category_id: Optional[int] = None
    ignore: bool = False

class ImportConfirm(BaseModel):
    account_id: int
    transactions: List[TransactionImport] # <--- List z dużej litery
