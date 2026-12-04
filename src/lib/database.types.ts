// The database as the website sees it. Written by hand to mirror supabase/migrations; once the project
// exists, `supabase gen types typescript` (or the Supabase MCP) should produce the same shapes.
// Rows are type aliases, not interfaces: the client only accepts shapes assignable to Record<string, unknown>.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type InquiryStatus = "new" | "contacted" | "quoted" | "won" | "closed";
export type PieceStatus = "draft" | "ready" | "archived";
export type MediaKind = "video" | "photo";

export type InquiryRow = {
  id: string;
  created_at: string;
  updated_at: string;
  status: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  role: string;
  project_type: string;
  product: string;
  location: string;
  timeline: string;
  installation: string;
  firebox_width_in: number | null;
  firebox_height_in: number | null;
  message: string;
  staff_notes: string;
  upload_key: string;
};

export type PieceRow = {
  id: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  status: string;
  name: string;
  category: string;
  product_slug: string;
  width_in: number | null;
  height_in: number | null;
  depth_in: number | null;
  color: string;
  texture: string;
  location: string;
  notes: string;
};

/** What the portal may set on a piece; everything else is filled in by the database. */
export type PieceDetails = Pick<
  PieceRow,
  "name" | "category" | "product_slug" | "width_in" | "height_in" | "depth_in" | "color" | "texture" | "location" | "notes"
>;

export type PieceMediaRow = {
  id: string;
  piece_id: string;
  created_at: string;
  kind: string;
  storage_path: string;
  thumb_path: string | null;
  mime_type: string;
  size_bytes: number;
  duration_seconds: number | null;
  width_px: number | null;
  height_px: number | null;
};

export type PieceWithMedia = PieceRow & { piece_media: PieceMediaRow[] };

export type Database = {
  public: {
    Tables: {
      inquiries: {
        Row: InquiryRow;
        // Inserts go through submit_inquiry(); staff may change only these two columns.
        Insert: Record<string, never>;
        Update: { status?: string; staff_notes?: string };
        Relationships: [];
      };
      pieces: {
        Row: PieceRow;
        Insert: Partial<PieceDetails> & { name: string; status?: string };
        Update: Partial<PieceDetails> & { status?: string };
        Relationships: [];
      };
      piece_media: {
        Row: PieceMediaRow;
        Insert: Omit<PieceMediaRow, "created_at">;
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "piece_media_piece_id_fkey";
            columns: ["piece_id"];
            isOneToOne: false;
            referencedRelation: "pieces";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      is_staff: { Args: Record<PropertyKey, never>; Returns: boolean };
      submit_inquiry: { Args: { inquiry: Json }; Returns: Json };
      inquiry_upload_open: { Args: { folder: string }; Returns: boolean };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
