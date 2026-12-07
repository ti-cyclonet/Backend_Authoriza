/**
 * Lo que la tienda pública de InOut (marketplace/:tenantId) necesita del
 * contrato de otra cuenta: el sector del negocio y su nombre y contacto, con la
 * misma forma del contrato (user.basicData...) para que el frontend no cambie.
 *
 * Nada más: ni documento, ni fechas, ni el paquete, ni datos de facturación.
 * El teléfono y el correo son los de contacto del negocio (persona jurídica) o
 * el teléfono de la persona natural, los mismos que la tienda ya muestra.
 */
export function storeProfileOf(contract: any) {
  const user = contract?.user ?? {};
  const le = user.basicData?.legalEntityData;
  const np = user.basicData?.naturalPersonData;
  return {
    businessSector: contract?.businessSector ?? 'general',
    user: {
      id: user.id,
      basicData: {
        legalEntityData: le
          ? { businessName: le.businessName, contactPhone: le.contactPhone, contactEmail: le.contactEmail }
          : null,
        naturalPersonData: np ? { firstName: np.firstName, firstSurname: np.firstSurname, phone: np.phone } : null,
      },
    },
  };
}
