export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      farms: {
        Row: {
          created_at: string
          district: string | null
          farmer_id: string
          id: string
          location: string | null
          name: string
          notes: string | null
          panchayat: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          district?: string | null
          farmer_id: string
          id?: string
          location?: string | null
          name: string
          notes?: string | null
          panchayat?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          district?: string | null
          farmer_id?: string
          id?: string
          location?: string | null
          name?: string
          notes?: string | null
          panchayat?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      farms: {
        Row: {
          created_at: string
          district: string | null
          farmer_id: string
          id: string
          location: string | null
          name: string
          notes: string | null
          panchayat: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          district?: string | null
          farmer_id: string
          id?: string
          location?: string | null
          name: string
          notes?: string | null
          panchayat?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          district?: string | null
          farmer_id?: string
          id?: string
          location?: string | null
          name?: string
          notes?: string | null
          panchayat?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      farmers: {
        Row: {
          account_number: string | null
          address: string | null
          bank_name: string | null
          created_at: string
          created_by: string | null
          district: string | null
          farm_location: string | null
          id: string
          ifsc_code: string | null
          mobile: string
          name: string
          notes: string | null
          panchayat: string | null
          updated_at: string
          whatsapp: string | null
        }
        Insert: {
          account_number?: string | null
          address?: string | null
          bank_name?: string | null
          created_at?: string
          created_by?: string | null
          district?: string | null
          farm_location?: string | null
          id?: string
          ifsc_code?: string | null
          mobile: string
          name: string
          notes?: string | null
          panchayat?: string | null
          updated_at?: string
          whatsapp?: string | null
        }
        Update: {
          account_number?: string | null
          address?: string | null
          bank_name?: string | null
          created_at?: string
          created_by?: string | null
          district?: string | null
          farm_location?: string | null
          id?: string
          ifsc_code?: string | null
          mobile?: string
          name?: string
          notes?: string | null
          panchayat?: string | null
          updated_at?: string
          whatsapp?: string | null
        }
        Relationships: []
      }
      order_sequences: {
        Row: {
          last_seq: number
          seq_date: string
          updated_at: string
        }
        Insert: {
          last_seq?: number
          seq_date: string
          updated_at?: string
        }
        Update: {
          last_seq?: number
          seq_date?: string
          updated_at?: string
        }
        Relationships: []
      }
      payments: {
        Row: {
          additional_charges: number
          additional_comments: string | null
          amount: number
          created_at: string
          created_by: string | null
          direction: string
          farmer_id: string | null
          id: string
          kind: string
          method: string | null
          notes: string | null
          party_name: string | null
          payment_date: string
          purchase_id: string | null
          reference_no: string | null
          sorting_id: string | null
          updated_at: string
        }
        Insert: {
          additional_charges?: number
          additional_comments?: string | null
          amount: number
          created_at?: string
          created_by?: string | null
          direction?: string
          farmer_id?: string | null
          id?: string
          kind: string
          method?: string | null
          notes?: string | null
          party_name?: string | null
          payment_date?: string
          purchase_id?: string | null
          reference_no?: string | null
          sorting_id?: string | null
          updated_at?: string
        }
        Update: {
          additional_charges?: number
          additional_comments?: string | null
          amount?: number
          created_at?: string
          created_by?: string | null
          direction?: string
          farmer_id?: string | null
          id?: string
          kind?: string
          method?: string | null
          notes?: string | null
          party_name?: string | null
          payment_date?: string
          purchase_id?: string | null
          reference_no?: string | null
          sorting_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_farmer_id_fkey"
            columns: ["farmer_id"]
            isOneToOne: false
            referencedRelation: "farmers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_sorting_id_fkey"
            columns: ["sorting_id"]
            isOneToOne: false
            referencedRelation: "sorting"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          active: boolean
          created_at: string
          id: string
          name: string
          unit: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          name: string
          unit?: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          name?: string
          unit?: string
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string | null
          id: string
          phone: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          full_name?: string | null
          id: string
          phone?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          full_name?: string | null
          id?: string
          phone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      purchases: {
        Row: {
          additional_charges: number
          additional_comments: string | null
          amount_paid: number
          bags: number | null
          bonus: number
          collection_status: string
          created_at: string
          deduction: number
          dispatch_date: string | null
          dispatch_status: string
          dispatch_type: string | null
          dispatched_by: string | null
          dry_qty_kg: number | null
          dry_sacks_count: number | null
          dryer_no: string | null
          drying_date: string | null
          drying_ratio: number | null
          drying_time: string | null
          farm_id: string | null
          collection_charge: number
          farmer_id: string
          final_amount: number
          grade: string | null
          gross_amount: number
          gross_weight: number
          id: string
          moisture: number | null
          net_weight: number
          order_no: string | null
          payment_status: string
          pending_amount: number
          polishing_date: string | null
          polishing_time: string | null
          product_id: string | null
          purchase_date: string
          rate: number
          raw_qty_kg: number | null
          receipt_no: string | null
          remarks: string | null
          sacks_count: number | null
          staff_id: string | null
          tare_weight: number
          updated_at: string
          used_transportation: boolean
          vehicle_number: string | null
          whatsapp_sent_at: string | null
        }
        Insert: {
          additional_charges?: number
          additional_comments?: string | null
          amount_paid?: number
          bags?: number | null
          bonus?: number
          collection_status?: string
          created_at?: string
          deduction?: number
          dispatch_date?: string | null
          dispatch_status?: string
          dispatch_type?: string | null
          dispatched_by?: string | null
          dry_qty_kg?: number | null
          dry_sacks_count?: number | null
          dryer_no?: string | null
          drying_date?: string | null
          drying_ratio?: number | null
          drying_time?: string | null
          farm_id?: string | null
          collection_charge?: number
          farmer_id: string
          final_amount?: number
          grade?: string | null
          gross_amount?: number
          gross_weight?: number
          id?: string
          moisture?: number | null
          net_weight?: number
          order_no?: string | null
          payment_status?: string
          pending_amount?: number
          polishing_date?: string | null
          polishing_time?: string | null
          product_id?: string | null
          purchase_date?: string
          rate?: number
          raw_qty_kg?: number | null
          receipt_no?: string | null
          remarks?: string | null
          sacks_count?: number | null
          staff_id?: string | null
          tare_weight?: number
          updated_at?: string
          used_transportation?: boolean
          vehicle_number?: string | null
          whatsapp_sent_at?: string | null
        }
        Update: {
          additional_charges?: number
          additional_comments?: string | null
          amount_paid?: number
          bags?: number | null
          bonus?: number
          collection_status?: string
          created_at?: string
          deduction?: number
          dispatch_date?: string | null
          dispatch_status?: string
          dispatch_type?: string | null
          dispatched_by?: string | null
          dry_qty_kg?: number | null
          dry_sacks_count?: number | null
          dryer_no?: string | null
          drying_date?: string | null
          drying_ratio?: number | null
          drying_time?: string | null
          farm_id?: string | null
          collection_charge?: number
          farmer_id?: string
          final_amount?: number
          grade?: string | null
          gross_amount?: number
          gross_weight?: number
          id?: string
          moisture?: number | null
          net_weight?: number
          order_no?: string | null
          payment_status?: string
          pending_amount?: number
          polishing_date?: string | null
          polishing_time?: string | null
          product_id?: string | null
          purchase_date?: string
          rate?: number
          raw_qty_kg?: number | null
          receipt_no?: string | null
          remarks?: string | null
          sacks_count?: number | null
          staff_id?: string | null
          tare_weight?: number
          updated_at?: string
          used_transportation?: boolean
          vehicle_number?: string | null
          whatsapp_sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchases_farmer_id_fkey"
            columns: ["farmer_id"]
            isOneToOne: false
            referencedRelation: "farmers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      settings: {
        Row: {
          company_logo_url: string | null
          company_name: string
          currency: string
          default_unit: string
          id: number
          updated_at: string
          whatsapp_template: string
        }
        Insert: {
          company_logo_url?: string | null
          company_name?: string
          currency?: string
          default_unit?: string
          id?: number
          updated_at?: string
          whatsapp_template?: string
        }
        Update: {
          company_logo_url?: string | null
          company_name?: string
          currency?: string
          default_unit?: string
          id?: number
          updated_at?: string
          whatsapp_template?: string
        }
        Relationships: []
      }
      sorting: {
        Row: {
          additional_charges: number
          additional_comments: string | null
          amount: number | null
          amount_paid: number
          created_at: string
          created_by: string | null
          customer_name: string
          customer_phone: string | null
          end_time: string | null
          id: string
          notes: string | null
          payment_status: string
          pending_amount: number
          quantity_kg: number | null
          rate_per_kg: number | null
          receipt_no: string | null
          sacks_used_and_paid: number | null
          sort_date: string
          start_time: string | null
          updated_at: string
        }
        Insert: {
          additional_charges?: number
          additional_comments?: string | null
          amount?: number | null
          amount_paid?: number
          created_at?: string
          created_by?: string | null
          customer_name: string
          customer_phone?: string | null
          end_time?: string | null
          id?: string
          notes?: string | null
          payment_status?: string
          pending_amount?: number
          quantity_kg?: number | null
          rate_per_kg?: number | null
          receipt_no?: string | null
          sacks_used_and_paid?: number | null
          sort_date?: string
          start_time?: string | null
          updated_at?: string
        }
        Update: {
          additional_charges?: number
          additional_comments?: string | null
          amount?: number | null
          amount_paid?: number
          created_at?: string
          created_by?: string | null
          customer_name?: string
          customer_phone?: string | null
          end_time?: string | null
          id?: string
          notes?: string | null
          payment_status?: string
          pending_amount?: number
          quantity_kg?: number | null
          rate_per_kg?: number | null
          receipt_no?: string | null
          sacks_used_and_paid?: number | null
          sort_date?: string
          start_time?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      warehouse_sequences: {
        Row: {
          last_seq: number
          seq_date: string
          updated_at: string
        }
        Insert: {
          last_seq?: number
          seq_date: string
          updated_at?: string
        }
        Update: {
          last_seq?: number
          seq_date?: string
          updated_at?: string
        }
        Relationships: []
      }
      warehousing: {
        Row: {
          amount_received: number
          commodity: string
          created_at: string
          created_by: string | null
          customer_phone: string | null
          entry_date: string
          entry_no: string | null
          farmer_id: string | null
          farmer_name: string
          grade: string | null
          id: string
          net_weight: number
          num_sacks: number | null
          payment_status: string
          pending_amount: number
          rate_per_kg_per_day: number
          reference_no: string | null
          remarks: string | null
          status: string
          storage_days: number
          total_amount: number
          updated_at: string
          warehouse_charge: number
          warehouse_in_date: string
          warehouse_out_date: string | null
        }
        Insert: {
          amount_received?: number
          commodity: string
          created_at?: string
          created_by?: string | null
          customer_phone?: string | null
          entry_date?: string
          entry_no?: string | null
          farmer_id?: string | null
          farmer_name: string
          grade?: string | null
          id?: string
          net_weight?: number
          num_sacks?: number | null
          payment_status?: string
          pending_amount?: number
          rate_per_kg_per_day?: number
          reference_no?: string | null
          remarks?: string | null
          status?: string
          storage_days?: number
          total_amount?: number
          updated_at?: string
          warehouse_charge?: number
          warehouse_in_date?: string
          warehouse_out_date?: string | null
        }
        Update: {
          amount_received?: number
          commodity?: string
          created_at?: string
          created_by?: string | null
          customer_phone?: string | null
          entry_date?: string
          entry_no?: string | null
          farmer_id?: string | null
          farmer_name?: string
          grade?: string | null
          id?: string
          net_weight?: number
          num_sacks?: number | null
          payment_status?: string
          pending_amount?: number
          rate_per_kg_per_day?: number
          reference_no?: string | null
          remarks?: string | null
          status?: string
          storage_days?: number
          total_amount?: number
          updated_at?: string
          warehouse_charge?: number
          warehouse_in_date?: string
          warehouse_out_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "warehousing_farmer_id_fkey"
            columns: ["farmer_id"]
            isOneToOne: false
            referencedRelation: "farmers"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      current_user_has_any_role: {
        Args: { _roles: Database["public"]["Enums"]["app_role"][] }
        Returns: boolean
      }
      generate_order_no: { Args: { p_date?: string }; Returns: string }
      generate_warehouse_entry_no: {
        Args: { p_date?: string }
        Returns: string
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "admin" | "staff" | "accountant" | "owner"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "staff", "accountant", "owner"],
    },
  },
} as const
