/** Glosario de educación financiera (claves usadas por las recomendaciones). */
export const GLOSSARY: Record<string, { term: string; text: string }> = {
  liquidez: { term: 'Liquidez', text: 'Qué tan rápido podés convertir algo en dinero para usarlo sin perder valor. Una cuenta es muy líquida; un plazo fijo, no hasta que vence; una propiedad, muy poco.' },
  fondo_emergencia: { term: 'Fondo de emergencia', text: 'Ahorro reservado para imprevistos (quedarte sin ingreso, una reparación, salud). Se recomienda entre 3 y 6 meses de gastos, en algo seguro y disponible en el día.' },
  remunerada: { term: 'Cuenta remunerada', text: 'Cuenta (de banco o billetera) que paga interés diario por el saldo y se puede usar en cualquier momento. Suele tener un tope: por encima, no paga.' },
  money_market: { term: 'FCI money market', text: 'Fondo común de inversión que coloca el dinero a muy corto plazo. Se rescata en el día y rinde parecido a una remunerada. Es lo que usa, por ejemplo, Mercado Pago.' },
  plazo_fijo: { term: 'Plazo fijo', text: 'Depósito por un plazo (mínimo 30 días) a una tasa conocida de antemano. No se puede usar el dinero hasta el vencimiento.' },
  tna: { term: 'TNA y TEA', text: 'TNA es la tasa nominal anual: la que se anuncia. TEA es la efectiva: lo que realmente ganás en un año si reinvertís los intereses. Con TNA 24% y reinversión mensual, la TEA es ~26,8%.' },
  cft: { term: 'CFT (costo financiero total)', text: 'Lo que realmente te cuesta un préstamo por año, sumando tasa, seguros, comisiones e IVA. Es el número para comparar préstamos y para decidir si conviene cancelarlo.' },
  tasa_real: { term: 'Tasa real', text: 'Lo que ganás descontada la inflación. Si un plazo fijo rinde 2% por mes y la inflación es 2,5%, la tasa real es negativa: el saldo sube pero compra menos.' },
  cer: { term: 'CER / UVA', text: 'Índices que siguen la inflación. Los bonos CER y el plazo fijo UVA ajustan el capital por inflación y pagan una tasa extra, así que protegen el poder de compra.' },
  mep: { term: 'Dólar MEP', text: 'Dólar que se compra legalmente a través de bonos en una cuenta de inversión (por ejemplo IOL). Suele ser la forma más barata de dolarizarse.' },
  promediar: { term: 'Promediar (comprar de a poco)', text: 'Invertir un monto fijo todos los meses en lugar de todo junto. Así comprás a distintos precios y evitás el riesgo de entrar justo en un pico.' },
  cedear: { term: 'CEDEAR', text: 'Certificado que representa acciones de empresas del exterior (Apple, Coca-Cola, etc.) y cotiza en pesos en Argentina. Sigue al dólar y a la bolsa: puede subir y bajar mucho.' },
  renta_variable: { term: 'Renta variable', text: 'Inversiones cuyo resultado no está asegurado (acciones, CEDEARs). Tienen más potencial y más riesgo que la renta fija (plazo fijo, bonos).' },
  diversificar: { term: 'Diversificar', text: 'Repartir el ahorro entre instrumentos distintos para que un mal resultado en uno no arrastre todo.' },
  horizonte: { term: 'Horizonte de inversión', text: 'Cuánto tiempo podés dejar el dinero sin necesitarlo. A más horizonte, más riesgo se puede asumir porque hay tiempo para recuperarse de caídas.' },
  objetivos: { term: 'Objetivos financieros', text: 'Metas con monto y fecha (escritura, auto, viaje). Ayudan a decidir dónde poner cada peso según cuándo lo vas a necesitar.' },
};
