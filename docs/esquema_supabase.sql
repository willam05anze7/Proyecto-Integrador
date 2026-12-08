-- WARNING: This schema is for context only and is not meant to be run.
-- Table order and constraints may not be valid for execution.

CREATE TABLE public.sucursal (
  id_sucursal integer NOT NULL DEFAULT nextval('sucursal_id_sucursal_seq'::regclass),
  nombre character varying NOT NULL,
  direccion character varying NOT NULL,
  horario_atencion character varying,
  CONSTRAINT sucursal_pkey PRIMARY KEY (id_sucursal)
);
CREATE TABLE public.sucursal_telefono (
  id_telefono integer NOT NULL DEFAULT nextval('sucursal_telefono_id_telefono_seq'::regclass),
  id_sucursal integer NOT NULL,
  telefono character varying NOT NULL,
  CONSTRAINT sucursal_telefono_pkey PRIMARY KEY (id_telefono),
  CONSTRAINT sucursal_telefono_id_sucursal_fkey FOREIGN KEY (id_sucursal) REFERENCES public.sucursal(id_sucursal)
);
CREATE TABLE public.usuario (
  id_usuario integer NOT NULL DEFAULT nextval('usuario_id_usuario_seq'::regclass),
  id_sucursal integer NOT NULL,
  nombre character varying NOT NULL,
  usuario character varying NOT NULL UNIQUE,
  password character varying NOT NULL,
  email character varying,
  auth_user_id uuid UNIQUE,
  estado character varying NOT NULL DEFAULT 'activo'::character varying,
  intentos_fallidos integer NOT NULL DEFAULT 0,
  bloqueado_hasta timestamp with time zone,
  id_rol integer NOT NULL,
  CONSTRAINT usuario_pkey PRIMARY KEY (id_usuario),
  CONSTRAINT usuario_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id),
  CONSTRAINT usuario_id_rol_fkey FOREIGN KEY (id_rol) REFERENCES public.rol(id_rol),
  CONSTRAINT usuario_id_sucursal_fkey FOREIGN KEY (id_sucursal) REFERENCES public.sucursal(id_sucursal)
);
CREATE TABLE public.cliente (
  id_cliente integer NOT NULL DEFAULT nextval('cliente_id_cliente_seq'::regclass),
  tipo_documento character varying NOT NULL,
  numero_documento character varying NOT NULL,
  nombre character varying NOT NULL,
  apellido character varying NOT NULL,
  telefono character varying NOT NULL,
  email character varying NOT NULL UNIQUE,
  password character varying NOT NULL,
  fecha_nacimiento date NOT NULL,
  tipo_cliente character varying NOT NULL,
  numero_licencia character varying NOT NULL,
  vencimiento_licencia date NOT NULL,
  estado character varying NOT NULL,
  limite_credito numeric,
  plazo_credito integer,
  auth_user_id uuid UNIQUE,
  CONSTRAINT cliente_pkey PRIMARY KEY (id_cliente),
  CONSTRAINT cliente_auth_user_id_fkey FOREIGN KEY (auth_user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.categoria (
  id_categoria integer NOT NULL DEFAULT nextval('categoria_id_categoria_seq'::regclass),
  nombre character varying NOT NULL UNIQUE,
  experiencia_minima_anos integer NOT NULL DEFAULT 0,
  CONSTRAINT categoria_pkey PRIMARY KEY (id_categoria)
);
CREATE TABLE public.vehiculo (
  id_vehiculo integer NOT NULL DEFAULT nextval('vehiculo_id_vehiculo_seq'::regclass),
  id_sucursal integer NOT NULL,
  id_categoria integer NOT NULL,
  placa character varying NOT NULL UNIQUE,
  anio integer NOT NULL,
  color character varying,
  kilometraje_actual integer NOT NULL DEFAULT 0,
  monto_garantia numeric NOT NULL DEFAULT 0,
  tarifa_dia numeric NOT NULL DEFAULT 0,
  sector_estacionamiento character varying,
  estado character varying NOT NULL DEFAULT 'disponible'::character varying,
  id_modelo integer NOT NULL,
  imagen_url text,
  tarifa_semana numeric NOT NULL DEFAULT 0,
  tarifa_mes numeric NOT NULL DEFAULT 0,
  tipo_combustible character varying NOT NULL DEFAULT 'gasolina'::character varying,
  transmision character varying NOT NULL DEFAULT 'manual'::character varying,
  CONSTRAINT vehiculo_pkey PRIMARY KEY (id_vehiculo),
  CONSTRAINT vehiculo_id_modelo_fkey FOREIGN KEY (id_modelo) REFERENCES public.modelo(id_modelo),
  CONSTRAINT vehiculo_id_sucursal_fkey FOREIGN KEY (id_sucursal) REFERENCES public.sucursal(id_sucursal),
  CONSTRAINT vehiculo_id_categoria_fkey FOREIGN KEY (id_categoria) REFERENCES public.categoria(id_categoria)
);
CREATE TABLE public.vehiculo_accesorio (
  id_accesorio integer NOT NULL DEFAULT nextval('vehiculo_accesorio_id_accesorio_seq'::regclass),
  id_vehiculo integer NOT NULL,
  nombre_accesorio character varying NOT NULL,
  CONSTRAINT vehiculo_accesorio_pkey PRIMARY KEY (id_accesorio),
  CONSTRAINT vehiculo_accesorio_id_vehiculo_fkey FOREIGN KEY (id_vehiculo) REFERENCES public.vehiculo(id_vehiculo)
);
CREATE TABLE public.seguro (
  id_seguro integer NOT NULL DEFAULT nextval('seguro_id_seguro_seq'::regclass),
  id_vehiculo integer NOT NULL,
  tipo_seguro character varying NOT NULL,
  aseguradora character varying NOT NULL,
  deducible numeric,
  fecha_vencimiento date NOT NULL,
  CONSTRAINT seguro_pkey PRIMARY KEY (id_seguro),
  CONSTRAINT seguro_id_vehiculo_fkey FOREIGN KEY (id_vehiculo) REFERENCES public.vehiculo(id_vehiculo)
);
CREATE TABLE public.taller (
  id_taller integer NOT NULL DEFAULT nextval('taller_id_taller_seq'::regclass),
  nombre character varying NOT NULL,
  direccion character varying NOT NULL,
  telefono character varying NOT NULL,
  CONSTRAINT taller_pkey PRIMARY KEY (id_taller)
);
CREATE TABLE public.temporada (
  id_temporada integer NOT NULL DEFAULT nextval('temporada_id_temporada_seq'::regclass),
  nombre character varying NOT NULL UNIQUE,
  fecha_inicio date NOT NULL,
  fecha_fin date NOT NULL,
  porcentaje_incremento numeric NOT NULL DEFAULT 0,
  CONSTRAINT temporada_pkey PRIMARY KEY (id_temporada)
);
CREATE TABLE public.reserva (
  id_reserva integer NOT NULL DEFAULT nextval('reserva_id_reserva_seq'::regclass),
  id_cliente integer NOT NULL,
  id_vehiculo integer NOT NULL,
  id_temporada integer,
  fecha_reserva timestamp without time zone NOT NULL,
  fecha_inicio timestamp without time zone NOT NULL,
  fecha_fin timestamp without time zone NOT NULL,
  canal character varying NOT NULL,
  estado character varying NOT NULL,
  precio_aplicado numeric NOT NULL DEFAULT 0,
  descuento numeric,
  costo_total numeric NOT NULL DEFAULT 0,
  CONSTRAINT reserva_pkey PRIMARY KEY (id_reserva),
  CONSTRAINT reserva_id_cliente_fkey FOREIGN KEY (id_cliente) REFERENCES public.cliente(id_cliente),
  CONSTRAINT reserva_id_vehiculo_fkey FOREIGN KEY (id_vehiculo) REFERENCES public.vehiculo(id_vehiculo),
  CONSTRAINT reserva_id_temporada_fkey FOREIGN KEY (id_temporada) REFERENCES public.temporada(id_temporada)
);
CREATE TABLE public.extra (
  id_extra integer NOT NULL DEFAULT nextval('extra_id_extra_seq'::regclass),
  nombre character varying NOT NULL UNIQUE,
  costo_unitario numeric NOT NULL DEFAULT 0,
  CONSTRAINT extra_pkey PRIMARY KEY (id_extra)
);
CREATE TABLE public.reserva_extra (
  id_reserva integer NOT NULL,
  id_extra integer NOT NULL,
  cantidad integer NOT NULL DEFAULT 1,
  precio_cobrado numeric NOT NULL DEFAULT 0,
  CONSTRAINT reserva_extra_pkey PRIMARY KEY (id_reserva, id_extra),
  CONSTRAINT reserva_extra_id_reserva_fkey FOREIGN KEY (id_reserva) REFERENCES public.reserva(id_reserva),
  CONSTRAINT reserva_extra_id_extra_fkey FOREIGN KEY (id_extra) REFERENCES public.extra(id_extra)
);
CREATE TABLE public.alquiler (
  id_alquiler integer NOT NULL DEFAULT nextval('alquiler_id_alquiler_seq'::regclass),
  id_reserva integer NOT NULL,
  id_usuario integer NOT NULL,
  id_sucursal integer NOT NULL,
  fecha_alquiler timestamp without time zone NOT NULL,
  kilometraje_entrega integer NOT NULL DEFAULT 0,
  combustible_entrega character varying NOT NULL DEFAULT 'lleno'::character varying,
  CONSTRAINT alquiler_pkey PRIMARY KEY (id_alquiler),
  CONSTRAINT alquiler_id_reserva_fkey FOREIGN KEY (id_reserva) REFERENCES public.reserva(id_reserva),
  CONSTRAINT alquiler_id_usuario_fkey FOREIGN KEY (id_usuario) REFERENCES public.usuario(id_usuario),
  CONSTRAINT alquiler_id_sucursal_fkey FOREIGN KEY (id_sucursal) REFERENCES public.sucursal(id_sucursal)
);
CREATE TABLE public.mantenimiento (
  id_mantenimiento integer NOT NULL DEFAULT nextval('mantenimiento_id_mantenimiento_seq'::regclass),
  id_vehiculo integer NOT NULL,
  id_taller integer NOT NULL,
  tipo_mantenimiento character varying NOT NULL,
  fecha_programada date NOT NULL,
  kilometraje_ingreso integer NOT NULL DEFAULT 0,
  costo_estimado numeric,
  costo_total numeric,
  CONSTRAINT mantenimiento_pkey PRIMARY KEY (id_mantenimiento),
  CONSTRAINT mantenimiento_id_vehiculo_fkey FOREIGN KEY (id_vehiculo) REFERENCES public.vehiculo(id_vehiculo),
  CONSTRAINT mantenimiento_id_taller_fkey FOREIGN KEY (id_taller) REFERENCES public.taller(id_taller)
);
CREATE TABLE public.contrato (
  id_contrato integer NOT NULL DEFAULT nextval('contrato_id_contrato_seq'::regclass),
  id_alquiler integer NOT NULL,
  fecha_firma timestamp without time zone NOT NULL,
  terminos_aceptados boolean NOT NULL DEFAULT false,
  CONSTRAINT contrato_pkey PRIMARY KEY (id_contrato),
  CONSTRAINT contrato_id_alquiler_fkey FOREIGN KEY (id_alquiler) REFERENCES public.alquiler(id_alquiler)
);
CREATE TABLE public.incidente (
  id_incidente integer NOT NULL DEFAULT nextval('incidente_id_incidente_seq'::regclass),
  id_vehiculo integer NOT NULL,
  tipo character varying NOT NULL,
  fecha_hora timestamp without time zone NOT NULL,
  ubicacion character varying,
  descripcion text,
  monto numeric,
  id_alquiler integer,
  CONSTRAINT incidente_pkey PRIMARY KEY (id_incidente),
  CONSTRAINT incidente_id_alquiler_fkey FOREIGN KEY (id_alquiler) REFERENCES public.alquiler(id_alquiler),
  CONSTRAINT incidente_id_vehiculo_fkey FOREIGN KEY (id_vehiculo) REFERENCES public.vehiculo(id_vehiculo)
);
CREATE TABLE public.devolucion (
  id_devolucion integer NOT NULL DEFAULT nextval('devolucion_id_devolucion_seq'::regclass),
  id_alquiler integer NOT NULL,
  fecha_devolucion timestamp without time zone NOT NULL,
  kilometraje_devolucion integer NOT NULL DEFAULT 0,
  combustible_devolucion character varying NOT NULL DEFAULT 'lleno'::character varying,
  cargos_adicionales numeric,
  garantia_devuelta boolean NOT NULL DEFAULT false,
  CONSTRAINT devolucion_pkey PRIMARY KEY (id_devolucion),
  CONSTRAINT devolucion_id_alquiler_fkey FOREIGN KEY (id_alquiler) REFERENCES public.alquiler(id_alquiler)
);
CREATE TABLE public.factura (
  id_factura integer NOT NULL DEFAULT nextval('factura_id_factura_seq'::regclass),
  numero_factura character varying NOT NULL UNIQUE,
  nit character varying NOT NULL,
  fecha_emision timestamp without time zone NOT NULL,
  total numeric NOT NULL,
  CONSTRAINT factura_pkey PRIMARY KEY (id_factura)
);
CREATE TABLE public.pago (
  id_pago integer NOT NULL DEFAULT nextval('pago_id_pago_seq'::regclass),
  id_reserva integer NOT NULL,
  id_factura integer,
  concepto character varying NOT NULL,
  monto numeric NOT NULL,
  metodo_pago character varying NOT NULL,
  fecha_pago timestamp without time zone NOT NULL,
  tipo_pago character varying NOT NULL,
  CONSTRAINT pago_pkey PRIMARY KEY (id_pago),
  CONSTRAINT pago_id_reserva_fkey FOREIGN KEY (id_reserva) REFERENCES public.reserva(id_reserva),
  CONSTRAINT pago_id_factura_fkey FOREIGN KEY (id_factura) REFERENCES public.factura(id_factura)
);
CREATE TABLE public.rol (
  id_rol integer GENERATED ALWAYS AS IDENTITY NOT NULL,
  nombre character varying NOT NULL UNIQUE,
  CONSTRAINT rol_pkey PRIMARY KEY (id_rol)
);
CREATE TABLE public.modelo (
  id_modelo integer GENERATED ALWAYS AS IDENTITY NOT NULL,
  marca character varying NOT NULL,
  nombre_modelo character varying NOT NULL,
  CONSTRAINT modelo_pkey PRIMARY KEY (id_modelo)
);
CREATE TABLE public.sucursal_horario (
  id_horario integer GENERATED ALWAYS AS IDENTITY NOT NULL,
  id_sucursal integer NOT NULL,
  dia_semana smallint NOT NULL CHECK (dia_semana >= 1 AND dia_semana <= 7),
  hora_apertura time without time zone,
  hora_cierre time without time zone,
  cerrado boolean NOT NULL DEFAULT false,
  CONSTRAINT sucursal_horario_pkey PRIMARY KEY (id_horario),
  CONSTRAINT sucursal_horario_id_sucursal_fkey FOREIGN KEY (id_sucursal) REFERENCES public.sucursal(id_sucursal)
);
CREATE TABLE public.traslado (
  id_traslado integer GENERATED ALWAYS AS IDENTITY NOT NULL,
  id_vehiculo integer NOT NULL,
  id_sucursal_origen integer NOT NULL,
  id_sucursal_destino integer NOT NULL,
  id_usuario integer NOT NULL,
  fecha_salida timestamp without time zone NOT NULL,
  fecha_llegada timestamp without time zone,
  estado character varying NOT NULL DEFAULT 'en_traslado'::character varying,
  CONSTRAINT traslado_pkey PRIMARY KEY (id_traslado),
  CONSTRAINT traslado_id_vehiculo_fkey FOREIGN KEY (id_vehiculo) REFERENCES public.vehiculo(id_vehiculo),
  CONSTRAINT traslado_id_sucursal_origen_fkey FOREIGN KEY (id_sucursal_origen) REFERENCES public.sucursal(id_sucursal),
  CONSTRAINT traslado_id_sucursal_destino_fkey FOREIGN KEY (id_sucursal_destino) REFERENCES public.sucursal(id_sucursal),
  CONSTRAINT traslado_id_usuario_fkey FOREIGN KEY (id_usuario) REFERENCES public.usuario(id_usuario)
);
