
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "ai_usage": {
                  Row: {
                    "day": string,"input_tokens": number,"output_tokens": number,"requests": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "day"?: string,"input_tokens"?: number,"output_tokens"?: number,"requests"?: number,"user_id": string
                  }
                  Update: {
                    "day"?: string,"input_tokens"?: number,"output_tokens"?: number,"requests"?: number,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"calendar_events": {
                  Row: {
                    "all_day": boolean,"calendar_id": string,"end_at": string,"id": string,"source": Database["public"]['Enums']["calendar_event_source"],"start_at": string,"tags": (string)[],"timezone": string,"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "all_day"?: boolean,"calendar_id": string,"end_at": string,"id": string,"source"?: Database["public"]['Enums']["calendar_event_source"],"start_at": string,"tags"?: (string)[],"timezone": string,"title": string,"user_id"?: string
                  }
                  Update: {
                    "all_day"?: boolean,"calendar_id"?: string,"end_at"?: string,"id"?: string,"source"?: Database["public"]['Enums']["calendar_event_source"],"start_at"?: string,"tags"?: (string)[],"timezone"?: string,"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"cards_cards": {
                  Row: {
                    "created_at": string,"due_at": string | null,"end_at": string | null,"id": string,"person_name": string | null,"source_end": number,"source_ms": number | null,"source_note_id": string,"source_start": number,"source_stt_note_id": string | null,"start_at": string | null,"status": Database["public"]['Enums']["cards_card_status"],"tags": (string)[],"title": string,"type": Database["public"]['Enums']["cards_card_type"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"due_at"?: string | null,"end_at"?: string | null,"id": string,"person_name"?: string | null,"source_end": number,"source_ms"?: number | null,"source_note_id": string,"source_start": number,"source_stt_note_id"?: string | null,"start_at"?: string | null,"status"?: Database["public"]['Enums']["cards_card_status"],"tags"?: (string)[],"title": string,"type": Database["public"]['Enums']["cards_card_type"],"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"due_at"?: string | null,"end_at"?: string | null,"id"?: string,"person_name"?: string | null,"source_end"?: number,"source_ms"?: number | null,"source_note_id"?: string,"source_start"?: number,"source_stt_note_id"?: string | null,"start_at"?: string | null,"status"?: Database["public"]['Enums']["cards_card_status"],"tags"?: (string)[],"title"?: string,"type"?: Database["public"]['Enums']["cards_card_type"],"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"devlog_devlogs": {
                  Row: {
                    "author": string,"body": string,"created_at": string,"user_id": string,"week": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author": string,"body": string,"created_at"?: string,"user_id"?: string,"week": string
                  }
                  Update: {
                    "author"?: string,"body"?: string,"created_at"?: string,"user_id"?: string,"week"?: string
                  }
                  Relationships: [
                    
                  ]
                },"devquiz_results": {
                  Row: {
                    "answers": NonNullable<Json>,"author": string,"comment": string,"created_at": string,"score": number,"user_id": string,"week": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answers"?: NonNullable<Json>,"author": string,"comment"?: string,"created_at"?: string,"score": number,"user_id"?: string,"week": string
                  }
                  Update: {
                    "answers"?: NonNullable<Json>,"author"?: string,"comment"?: string,"created_at"?: string,"score"?: number,"user_id"?: string,"week"?: string
                  }
                  Relationships: [
                    
                  ]
                },"docs_documents": {
                  Row: {
                    "body": string,"card_ids": (string)[],"created_at": string,"id": string,"tags": (string)[],"template_id": string,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string,"card_ids"?: (string)[],"created_at"?: string,"id": string,"tags"?: (string)[],"template_id": string,"title": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "body"?: string,"card_ids"?: (string)[],"created_at"?: string,"id"?: string,"tags"?: (string)[],"template_id"?: string,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"docs_sessions": {
                  Row: {
                    "created_at": string,"id": string,"last_document_id": string | null,"source_note_id": string | null,"source_text": string | null,"tags": (string)[],"template_id": string | null,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id": string,"last_document_id"?: string | null,"source_note_id"?: string | null,"source_text"?: string | null,"tags"?: (string)[],"template_id"?: string | null,"title": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"last_document_id"?: string | null,"source_note_id"?: string | null,"source_text"?: string | null,"tags"?: (string)[],"template_id"?: string | null,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"exec_records": {
                  Row: {
                    "actual_minutes": number | null,"card_id": string,"id": string,"memo": string | null,"recorded_at": string,"result": Database["public"]['Enums']["exec_result"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actual_minutes"?: number | null,"card_id": string,"id": string,"memo"?: string | null,"recorded_at"?: string,"result": Database["public"]['Enums']["exec_result"],"user_id"?: string
                  }
                  Update: {
                    "actual_minutes"?: number | null,"card_id"?: string,"id"?: string,"memo"?: string | null,"recorded_at"?: string,"result"?: Database["public"]['Enums']["exec_result"],"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"files": {
                  Row: {
                    "created_at": string,"id": string,"key": string,"mime": string,"size": number,"status": Database["public"]['Enums']["files_status"],"thumbnail_key": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"key": string,"mime": string,"size": number,"status"?: Database["public"]['Enums']["files_status"],"thumbnail_key"?: string | null,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"key"?: string,"mime"?: string,"size"?: number,"status"?: Database["public"]['Enums']["files_status"],"thumbnail_key"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"notes_checklists": {
                  Row: {
                    "created_at": string,"id": string,"items": NonNullable<Json>,"note_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id": string,"items"?: NonNullable<Json>,"note_id": string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"items"?: NonNullable<Json>,"note_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notes_checklists_user_id_note_id_fkey"
      columns: ["user_id","note_id"]
isOneToOne: false
      referencedRelation: "notes_notes"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"notes_notes": {
                  Row: {
                    "collaborators": (string)[],"created_at": string,"id": string,"important_at": string | null,"moved_to": Database["public"]['Enums']["notes_moved_to"] | null,"reminder_ats": (string)[],"reminder_time_zone": string | null,"tags": (string)[],"text": string,"trashed_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "collaborators"?: (string)[],"created_at"?: string,"id": string,"important_at"?: string | null,"moved_to"?: Database["public"]['Enums']["notes_moved_to"] | null,"reminder_ats"?: (string)[],"reminder_time_zone"?: string | null,"tags"?: (string)[],"text": string,"trashed_at"?: string | null,"user_id"?: string
                  }
                  Update: {
                    "collaborators"?: (string)[],"created_at"?: string,"id"?: string,"important_at"?: string | null,"moved_to"?: Database["public"]['Enums']["notes_moved_to"] | null,"reminder_ats"?: (string)[],"reminder_time_zone"?: string | null,"tags"?: (string)[],"text"?: string,"trashed_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"stt_notes": {
                  Row: {
                    "created_at": string,"duration_ms": number,"id": string,"marks": NonNullable<Json>,"model_id": string | null,"recording_id": string | null,"segments": NonNullable<Json>,"speaker_names": NonNullable<Json>,"text": string,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"duration_ms"?: number,"id": string,"marks"?: NonNullable<Json>,"model_id"?: string | null,"recording_id"?: string | null,"segments"?: NonNullable<Json>,"speaker_names"?: NonNullable<Json>,"text"?: string,"title": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"duration_ms"?: number,"id"?: string,"marks"?: NonNullable<Json>,"model_id"?: string | null,"recording_id"?: string | null,"segments"?: NonNullable<Json>,"speaker_names"?: NonNullable<Json>,"text"?: string,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"stt_transforms": {
                  Row: {
                    "created_at": string,"id": string,"instructions": string,"sort_order": number,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id": string,"instructions": string,"sort_order"?: number,"title": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"instructions"?: string,"sort_order"?: number,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"tags_categories": {
                  Row: {
                    "color": string | null,"created_at": string,"id": string,"name": string,"sort_order": number,"tags": (string)[],"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "color"?: string | null,"created_at"?: string,"id": string,"name": string,"sort_order"?: number,"tags"?: (string)[],"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "color"?: string | null,"created_at"?: string,"id"?: string,"name"?: string,"sort_order"?: number,"tags"?: (string)[],"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"tags_dismissed_suggestions": {
                  Row: {
                    "created_at": string,"id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id": string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"team_members": {
                  Row: {
                    "email": string,"role": string
                  }
                  ComputedFields: never
                  Insert: {
                    "email": string,"role": string
                  }
                  Update: {
                    "email"?: string,"role"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "ai_add_tokens":
{ Args: { "p_input": number,"p_output": number,"p_user": string }; Returns: undefined
                           },
"ai_take_request":
{ Args: { "p_limit": number,"p_user": string }; Returns: boolean
                           },
"my_team_role":
{ Args: Record<PropertyKey, never>; Returns: string
                           }
          }
          Enums: {
            "calendar_event_source": "google","cards_card_status": "suggested"|"confirmed"|"dismissed","cards_card_type": "event"|"task"|"person"|"idea","exec_result": "done"|"partial"|"not_done"|"unknown","files_status": "pending"|"ready","notes_moved_to": "checklist"|"session"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "calendar_event_source": ["google"],"cards_card_status": ["suggested", "confirmed", "dismissed"],"cards_card_type": ["event", "task", "person", "idea"],"exec_result": ["done", "partial", "not_done", "unknown"],"files_status": ["pending", "ready"],"notes_moved_to": ["checklist", "session"]
          }
        }
} as const
