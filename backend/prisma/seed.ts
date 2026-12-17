import { PrismaClient, RoleCode } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { ALL_PERMISSIONS, ROLE_PERMISSION_MAP } from '../src/utils/permissions';
import { ensureDefaultWhatsAppTemplates } from '../src/services/notifications/whatsappTemplate.service';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding Hotel & Homestay Management database...');

  // 1. Permissions
  for (const perm of ALL_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { code: perm.code },
      update: { module: perm.module, description: perm.description },
      create: {
        code: perm.code,
        module: perm.module,
        description: perm.description,
      },
    });
  }

  const allPerms = await prisma.permission.findMany();
  const permIdByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  // 2. Roles & RolePermissions
  const rolesMeta: Array<{ code: RoleCode; name: string; description: string }> = [
    { code: 'ADMIN', name: 'Owner / Admin', description: 'Full system access' },
    { code: 'RECEPTIONIST', name: 'Receptionist', description: 'Front-desk bookings, stays, and billing' },
    { code: 'ACCOUNTANT', name: 'Accountant', description: 'Invoices, payments, expenses, and reports' },
  ];

  const roleIdByCode = new Map<RoleCode, string>();
  for (const r of rolesMeta) {
    const role = await prisma.role.upsert({
      where: { code: r.code },
      update: { name: r.name, description: r.description },
      create: r,
    });
    roleIdByCode.set(r.code, role.id);

    const allowedCodes = ROLE_PERMISSION_MAP[r.code];
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: allowedCodes
        .map((code) => permIdByCode.get(code))
        .filter((id): id is string => Boolean(id))
        .map((permissionId) => ({ roleId: role.id, permissionId })),
      skipDuplicates: true,
    });
  }

  // 3. Default Users (development / initial setup)
  const adminPasswordHash = await bcrypt.hash('Admin@12345', 12);
  const staffPasswordHash = await bcrypt.hash('Staff@12345', 12);

  await prisma.user.upsert({
    where: { email: 'admin@homestay.local' },
    update: {},
    create: {
      fullName: 'Property Owner',
      email: 'admin@homestay.local',
      mobile: '9800000001',
      passwordHash: adminPasswordHash,
      roleId: roleIdByCode.get('ADMIN')!,
      isActive: true,
    },
  });

  await prisma.user.upsert({
    where: { email: 'reception@homestay.local' },
    update: {},
    create: {
      fullName: 'Front Desk Receptionist',
      email: 'reception@homestay.local',
      mobile: '9800000002',
      passwordHash: staffPasswordHash,
      roleId: roleIdByCode.get('RECEPTIONIST')!,
      isActive: true,
    },
  });

  await prisma.user.upsert({
    where: { email: 'accounts@homestay.local' },
    update: {},
    create: {
      fullName: 'Property Accountant',
      email: 'accounts@homestay.local',
      mobile: '9800000003',
      passwordHash: staffPasswordHash,
      roleId: roleIdByCode.get('ACCOUNTANT')!,
      isActive: true,
    },
  });

  // 4. Property & Settings (Single-property setup)
  let property = await prisma.property.findFirst();
  if (!property) {
    property = await prisma.property.create({
      data: {
        name: 'Cedarwood Heritage Homestay',
        legalName: 'Cedarwood Hospitality Services',
        address: '14 Hillcrest Road, Near Old Market',
        city: 'Dehradun',
        state: 'Uttarakhand',
        stateCode: '05',
        postalCode: '248001',
        country: 'India',
        phone: '+91 98000 12345',
        email: 'desk@cedarwoodhomestay.in',
        website: 'https://cedarwoodhomestay.in',
      },
    });
  }

  await prisma.propertySettings.upsert({
    where: { propertyId: property.id },
    update: {},
    create: {
      propertyId: property.id,
      currencyCode: 'INR',
      currencySymbol: '₹',
      timezone: 'Asia/Kolkata',
      defaultCheckInTime: '13:00',
      defaultCheckOutTime: '11:00',
      bookingPrefix: 'BK',
      invoicePrefix: 'INV',
      creditNotePrefix: 'CN',
      receiptPrefix: 'RCP',
      invoiceFooterNote: 'Thank you for staying with us. We look forward to welcoming you again.',
      invoiceTerms: 'Subject to local jurisdiction. Check-out time is 11:00 AM unless extended.',
      authorizedSignatoryLabel: 'Authorized Signatory',
      isGstRegistered: false,
      gstin: null,
      applyGstOnRoom: true,
      applyGstOnServices: true,
    },
  });

  // 5. Default GST Tax Configurations (inactive or ready when GST is enabled)
  const existingTaxes = await prisma.taxConfiguration.count({ where: { propertyId: property.id } });
  if (existingTaxes === 0) {
    const effectiveFrom = new Date('2025-01-01T00:00:00Z');
    await prisma.taxConfiguration.createMany({
      data: [
        {
          propertyId: property.id,
          name: 'Accommodation GST 12% (Tariff up to 7500)',
          taxCategory: 'ACCOMMODATION',
          taxPercentage: '12.00',
          cgstPercent: '6.00',
          sgstPercent: '6.00',
          sacCode: '996311',
          minTariff: '1000.01',
          maxTariff: '7500.00',
          effectiveFrom,
          isActive: true,
        },
        {
          propertyId: property.id,
          name: 'Accommodation GST 18% (Tariff above 7500)',
          taxCategory: 'ACCOMMODATION',
          taxPercentage: '18.00',
          cgstPercent: '9.00',
          sgstPercent: '9.00',
          sacCode: '996311',
          minTariff: '7500.01',
          maxTariff: null,
          effectiveFrom,
          isActive: true,
        },
        {
          propertyId: property.id,
          name: 'Accommodation Exempt (Tariff up to 1000)',
          taxCategory: 'ACCOMMODATION',
          taxPercentage: '0.00',
          cgstPercent: '0.00',
          sgstPercent: '0.00',
          sacCode: '996311',
          minTariff: '0.00',
          maxTariff: '1000.00',
          effectiveFrom,
          isActive: true,
        },
        {
          propertyId: property.id,
          name: 'Food & Room Service GST 5%',
          taxCategory: 'FOOD',
          taxPercentage: '5.00',
          cgstPercent: '2.50',
          sgstPercent: '2.50',
          sacCode: '996331',
          effectiveFrom,
          isActive: true,
        },
        {
          propertyId: property.id,
          name: 'Other Services GST 18%',
          taxCategory: 'SERVICE',
          taxPercentage: '18.00',
          cgstPercent: '9.00',
          sgstPercent: '9.00',
          sacCode: '999799',
          effectiveFrom,
          isActive: true,
        },
      ],
    });
  }

  // 6. Expense Categories
  const expenseCategories = [
    { name: 'Electricity & Utilities', description: 'Power, water, gas, and internet bills' },
    { name: 'Staff Salaries', description: 'Monthly payroll and staff wages' },
    { name: 'Maintenance & Repairs', description: 'Plumbing, electrical, carpentry, AC service' },
    { name: 'Cleaning & Housekeeping', description: 'Detergents, toiletries, laundry supplies' },
    { name: 'Food & Kitchen Purchases', description: 'Groceries, milk, vegetables, kitchen consumables' },
    { name: 'Other Operating Expenses', description: 'Miscellaneous property operating costs' },
  ];
  for (const cat of expenseCategories) {
    await prisma.expenseCategory.upsert({
      where: { name: cat.name },
      update: { description: cat.description },
      create: cat,
    });
  }

  // 7. Room Types, Rate Plans, and Rooms
  const roomTypesData = [
    {
      name: 'Standard',
      code: 'STD',
      description: 'Comfortable standard room with queen bed and attached bath',
      baseMaxGuests: 2,
      maxExtraGuests: 1,
      rate: {
        hourlyRate: '400.00',
        nightlyRate: '1800.00',
        minHourlyDuration: 2,
        hourlyGraceMinutes: 15,
        additionalHourRate: '350.00',
        extraGuestCharge: '400.00',
      },
      rooms: [
        { roomNumber: '101', floor: '1st Floor', maxGuests: 2, description: 'Courtyard view standard room' },
        { roomNumber: '102', floor: '1st Floor', maxGuests: 2, description: 'Garden side standard room' },
      ],
    },
    {
      name: 'Deluxe',
      code: 'DLX',
      description: 'Spacious deluxe room with balcony and workspace',
      baseMaxGuests: 2,
      maxExtraGuests: 1,
      rate: {
        hourlyRate: '550.00',
        nightlyRate: '2600.00',
        minHourlyDuration: 2,
        hourlyGraceMinutes: 15,
        additionalHourRate: '450.00',
        extraGuestCharge: '500.00',
      },
      rooms: [
        { roomNumber: '201', floor: '2nd Floor', maxGuests: 3, description: 'Hill view deluxe room with balcony' },
        { roomNumber: '202', floor: '2nd Floor', maxGuests: 3, description: 'Corner deluxe room with seating area' },
      ],
    },
    {
      name: 'Premium',
      code: 'PRM',
      description: 'Premium suite room with king bed and lounge area',
      baseMaxGuests: 3,
      maxExtraGuests: 1,
      rate: {
        hourlyRate: '750.00',
        nightlyRate: '3800.00',
        minHourlyDuration: 2,
        hourlyGraceMinutes: 15,
        additionalHourRate: '600.00',
        extraGuestCharge: '650.00',
      },
      rooms: [
        { roomNumber: '301', floor: '3rd Floor', maxGuests: 3, description: 'Terrace view premium room' },
      ],
    },
    {
      name: 'Family',
      code: 'FAM',
      description: 'Two-bed family suite ideal for 4-5 guests',
      baseMaxGuests: 4,
      maxExtraGuests: 2,
      rate: {
        hourlyRate: '950.00',
        nightlyRate: '4800.00',
        minHourlyDuration: 3,
        hourlyGraceMinutes: 15,
        additionalHourRate: '750.00',
        extraGuestCharge: '600.00',
      },
      rooms: [
        { roomNumber: '302', floor: '3rd Floor', maxGuests: 5, description: 'Large family suite with dual beds' },
      ],
    },
  ];

  const effectiveFrom = new Date('2025-01-01T00:00:00Z');
  for (const rt of roomTypesData) {
    const roomType = await prisma.roomType.upsert({
      where: {
        propertyId_code: { propertyId: property.id, code: rt.code },
      },
      update: {},
      create: {
        propertyId: property.id,
        name: rt.name,
        code: rt.code,
        description: rt.description,
        baseMaxGuests: rt.baseMaxGuests,
        maxExtraGuests: rt.maxExtraGuests,
      },
    });

    const rateCount = await prisma.ratePlan.count({ where: { roomTypeId: roomType.id } });
    if (rateCount === 0) {
      await prisma.ratePlan.create({
        data: {
          roomTypeId: roomType.id,
          name: `${rt.name} Standard Plan`,
          hourlyRate: rt.rate.hourlyRate,
          nightlyRate: rt.rate.nightlyRate,
          minHourlyDuration: rt.rate.minHourlyDuration,
          hourlyGraceMinutes: rt.rate.hourlyGraceMinutes,
          additionalHourRate: rt.rate.additionalHourRate,
          hourlyRoundingPolicy: 'CEIL_HOUR',
          nightlyPolicy: 'STANDARD_CHECKOUT',
          standardCheckInTime: '13:00',
          standardCheckOutTime: '11:00',
          maxGuests: rt.baseMaxGuests,
          extraGuestCharge: rt.rate.extraGuestCharge,
          earlyCheckInGraceMinutes: 60,
          earlyCheckInFeeType: 'NONE',
          earlyCheckInFee: '0.00',
          lateCheckOutGraceMinutes: 30,
          lateCheckOutFeeType: 'HOURLY',
          lateCheckOutFee: rt.rate.additionalHourRate,
          effectiveFrom,
          isActive: true,
        },
      });
    }

    for (const r of rt.rooms) {
      await prisma.room.upsert({
        where: { roomNumber: r.roomNumber },
        update: {},
        create: {
          propertyId: property.id,
          roomTypeId: roomType.id,
          roomNumber: r.roomNumber,
          floor: r.floor,
          maxGuests: r.maxGuests,
          description: r.description,
          operationalStatus: 'ACTIVE',
        },
      });
    }
  }

  await ensureDefaultWhatsAppTemplates();

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

