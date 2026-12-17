import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { BedDouble, Edit2, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Room, RoomType } from '../../types';
import { StatusBadge } from '../../components/StatusBadge';

interface RoomBlock {
  id: string;
  roomId: string;
  blockType: string;
  reason: string;
  startAt: string;
  endAt: string;
  isActive: boolean;
  room: { roomNumber: string; floor?: string | null };
}

export const RoomsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canEditRooms = hasPermission('rooms:write');
  const canBlockRooms = hasPermission('room_blocks:write');

  const [tab, setTab] = useState<'rooms' | 'types' | 'blocks'>('rooms');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [blocks, setBlocks] = useState<RoomBlock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Room Modal State
  const [showRoomModal, setShowRoomModal] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [roomForm, setRoomForm] = useState({
    roomNumber: '',
    roomTypeId: '',
    floor: '',
    maxGuests: 2,
    description: '',
    operationalStatus: 'ACTIVE' as 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE',
  });

  // RoomType Modal State
  const [showTypeModal, setShowTypeModal] = useState(false);
  const [editingType, setEditingType] = useState<RoomType | null>(null);
  const [typeForm, setTypeForm] = useState({
    name: '',
    code: '',
    description: '',
    baseMaxGuests: 2,
    maxExtraGuests: 1,
    isActive: true,
  });

  // Block Modal State
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [blockForm, setBlockForm] = useState({
    roomId: '',
    blockType: 'MAINTENANCE',
    reason: '',
    startAt: dayjs().format('YYYY-MM-DDTHH:mm'),
    endAt: dayjs().add(1, 'day').format('YYYY-MM-DDTHH:mm'),
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rRes, rtRes, blkRes] = await Promise.all([
        api.get('/rooms'),
        api.get('/room-types'),
        api.get('/rooms/blocks', { params: { activeOnly: 'true' } }),
      ]);
      setRooms(rRes.data.data);
      setRoomTypes(rtRes.data.data);
      setBlocks(blkRes.data.data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openNewRoom = () => {
    setEditingRoom(null);
    setRoomForm({
      roomNumber: '',
      roomTypeId: roomTypes[0]?.id || '',
      floor: '',
      maxGuests: 2,
      description: '',
      operationalStatus: 'ACTIVE',
    });
    setShowRoomModal(true);
  };

  const openEditRoom = (room: Room) => {
    setEditingRoom(room);
    setRoomForm({
      roomNumber: room.roomNumber,
      roomTypeId: room.roomTypeId,
      floor: room.floor || '',
      maxGuests: room.maxGuests,
      description: room.description || '',
      operationalStatus: room.operationalStatus,
    });
    setShowRoomModal(true);
  };

  const handleSaveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      if (editingRoom) {
        await api.put(`/rooms/${editingRoom.id}`, roomForm);
        setSuccessMsg(`Room ${roomForm.roomNumber} updated.`);
      } else {
        await api.post('/rooms', roomForm);
        setSuccessMsg(`Room ${roomForm.roomNumber} added.`);
      }
      setShowRoomModal(false);
      await loadData();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleDeleteRoom = async (room: Room) => {
    if (!window.confirm(`Delete room ${room.roomNumber}? Only unused rooms can be deleted.`)) return;
    setError(null);
    try {
      await api.delete(`/rooms/${room.id}`);
      setSuccessMsg(`Room ${room.roomNumber} deleted.`);
      await loadData();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleSaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (editingType) {
        await api.put(`/room-types/${editingType.id}`, typeForm);
        setSuccessMsg(`Room type ${typeForm.name} updated.`);
      } else {
        await api.post('/room-types', typeForm);
        setSuccessMsg(`Room type ${typeForm.name} created.`);
      }
      setShowTypeModal(false);
      await loadData();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleCreateBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/rooms/blocks', {
        ...blockForm,
        startAt: new Date(blockForm.startAt).toISOString(),
        endAt: new Date(blockForm.endAt).toISOString(),
      });
      setShowBlockModal(false);
      setSuccessMsg('Maintenance / hold block added.');
      await loadData();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleReleaseBlock = async (id: string) => {
    setError(null);
    try {
      await api.post(`/rooms/blocks/${id}/release`);
      setSuccessMsg('Room block released.');
      await loadData();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">Rooms &amp; Inventory</h5>
          <div className="text-muted small">
            Live occupancy derived from active stays, bookings, and maintenance blocks
          </div>
        </div>
        <div className="d-flex gap-2">
          {canBlockRooms && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
              onClick={() => {
                setBlockForm({
                  roomId: rooms[0]?.id || '',
                  blockType: 'MAINTENANCE',
                  reason: '',
                  startAt: dayjs().format('YYYY-MM-DDTHH:mm'),
                  endAt: dayjs().add(1, 'day').format('YYYY-MM-DDTHH:mm'),
                });
                setShowBlockModal(true);
              }}
            >
              <ShieldAlert size={14} />
              <span>Block Room</span>
            </button>
          )}
          {canEditRooms && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1"
                onClick={() => {
                  setEditingType(null);
                  setTypeForm({
                    name: '',
                    code: '',
                    description: '',
                    baseMaxGuests: 2,
                    maxExtraGuests: 1,
                    isActive: true,
                  });
                  setShowTypeModal(true);
                }}
              >
                <Plus size={14} />
                <span>Add Room Type</span>
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary d-flex align-items-center gap-1"
                onClick={openNewRoom}
              >
                <Plus size={14} />
                <span>Add Room</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'rooms' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('rooms')}
          >
            Rooms ({rooms.length})
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'types' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('types')}
          >
            Room Types ({roomTypes.length})
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'blocks' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('blocks')}
          >
            Maintenance Blocks ({blocks.length})
          </button>
        </li>
      </ul>

      {loading ? (
        <div className="panel-card p-4 text-center text-muted">Loading rooms...</div>
      ) : tab === 'rooms' ? (
        <div className="panel-card p-3">
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Room #</th>
                  <th>Type</th>
                  <th>Floor</th>
                  <th>Capacity</th>
                  <th>Rates (Hr / Night)</th>
                  <th>Live Status</th>
                  <th>Current Occupant</th>
                  {canEditRooms && <th className="text-end">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {rooms.map((room) => {
                  const rate = room.roomType?.ratePlans?.[0];
                  return (
                    <tr key={room.id}>
                      <td className="fw-bold">
                        <BedDouble size={14} className="me-1 text-muted" />
                        {room.roomNumber}
                      </td>
                      <td>{room.roomType?.name}</td>
                      <td>{room.floor || '-'}</td>
                      <td>{room.maxGuests} guests</td>
                      <td className="small">
                        {rate
                          ? `₹${Number(rate.hourlyRate).toFixed(0)}/hr | ₹${Number(rate.nightlyRate).toFixed(0)}/night`
                          : 'No rate plan'}
                      </td>
                      <td>
                        <StatusBadge status={room.liveOccupancyStatus || room.operationalStatus} />
                      </td>
                      <td className="small">
                        {room.activeStay
                          ? `${room.activeStay.guest.fullName} (${room.activeStay.booking.bookingNumber})`
                          : '-'}
                      </td>
                      {canEditRooms && (
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary me-1"
                            onClick={() => openEditRoom(room)}
                            title="Edit Room"
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger"
                            onClick={() => handleDeleteRoom(room)}
                            title="Delete Unused Room"
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'types' ? (
        <div className="panel-card p-3">
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Code</th>
                  <th>Base Max Guests</th>
                  <th>Max Extra Guests</th>
                  <th>Rooms Count</th>
                  <th>Status</th>
                  {canEditRooms && <th className="text-end">Action</th>}
                </tr>
              </thead>
              <tbody>
                {roomTypes.map((rt) => (
                  <tr key={rt.id}>
                    <td className="fw-semibold">{rt.name}</td>
                    <td>
                      <code>{rt.code}</code>
                    </td>
                    <td>{rt.baseMaxGuests}</td>
                    <td>{rt.maxExtraGuests}</td>
                    <td>{rt._count?.rooms ?? 0}</td>
                    <td>
                      <StatusBadge status={rt.isActive ? 'ACTIVE' : 'INACTIVE'} />
                    </td>
                    {canEditRooms && (
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary"
                          onClick={() => {
                            setEditingType(rt);
                            setTypeForm({
                              name: rt.name,
                              code: rt.code,
                              description: rt.description || '',
                              baseMaxGuests: rt.baseMaxGuests,
                              maxExtraGuests: rt.maxExtraGuests,
                              isActive: rt.isActive,
                            });
                            setShowTypeModal(true);
                          }}
                        >
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="panel-card p-3">
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Room #</th>
                  <th>Type</th>
                  <th>Reason</th>
                  <th>Start</th>
                  <th>End</th>
                  {canBlockRooms && <th className="text-end">Action</th>}
                </tr>
              </thead>
              <tbody>
                {blocks.map((b) => (
                  <tr key={b.id}>
                    <td className="fw-semibold">{b.room.roomNumber}</td>
                    <td>{b.blockType}</td>
                    <td>{b.reason}</td>
                    <td className="small">{dayjs(b.startAt).format('DD MMM YYYY HH:mm')}</td>
                    <td className="small">{dayjs(b.endAt).format('DD MMM YYYY HH:mm')}</td>
                    {canBlockRooms && (
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary"
                          onClick={() => handleReleaseBlock(b.id)}
                        >
                          Release Block
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {blocks.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-muted py-3 small">
                      No active room blocks
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Room Modal */}
      {showRoomModal && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleSaveRoom}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">
                    {editingRoom ? `Edit Room ${editingRoom.roomNumber}` : 'Add Room'}
                  </h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowRoomModal(false)}
                  />
                </div>
                <div className="modal-body">
                  <div className="row g-2">
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Room Number</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        required
                        value={roomForm.roomNumber}
                        onChange={(e) => setRoomForm({ ...roomForm, roomNumber: e.target.value })}
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Room Type</label>
                      <select
                        className="form-select form-select-sm"
                        required
                        value={roomForm.roomTypeId}
                        onChange={(e) => setRoomForm({ ...roomForm, roomTypeId: e.target.value })}
                      >
                        {roomTypes.map((rt) => (
                          <option key={rt.id} value={rt.id}>
                            {rt.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Floor / Location</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        value={roomForm.floor}
                        onChange={(e) => setRoomForm({ ...roomForm, floor: e.target.value })}
                      />
                    </div>
                    <div className="col-3">
                      <label className="form-label small fw-semibold">Max Guests</label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        className="form-control form-control-sm"
                        required
                        value={roomForm.maxGuests}
                        onChange={(e) =>
                          setRoomForm({ ...roomForm, maxGuests: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="col-3">
                      <label className="form-label small fw-semibold">Status</label>
                      <select
                        className="form-select form-select-sm"
                        value={roomForm.operationalStatus}
                        onChange={(e) =>
                          setRoomForm({
                            ...roomForm,
                            operationalStatus: e.target.value as Room['operationalStatus'],
                          })
                        }
                      >
                        <option value="ACTIVE">ACTIVE</option>
                        <option value="MAINTENANCE">MAINTENANCE</option>
                        <option value="INACTIVE">INACTIVE</option>
                      </select>
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Description</label>
                      <textarea
                        rows={2}
                        className="form-control form-control-sm"
                        value={roomForm.description}
                        onChange={(e) => setRoomForm({ ...roomForm, description: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowRoomModal(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary">
                    Save Room
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Room Type Modal */}
      {showTypeModal && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleSaveType}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">
                    {editingType ? 'Edit Room Type' : 'Add Room Type'}
                  </h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowTypeModal(false)}
                  />
                </div>
                <div className="modal-body">
                  <div className="row g-2">
                    <div className="col-7">
                      <label className="form-label small fw-semibold">Name</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        required
                        value={typeForm.name}
                        onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })}
                      />
                    </div>
                    <div className="col-5">
                      <label className="form-label small fw-semibold">Code</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        required
                        value={typeForm.code}
                        onChange={(e) =>
                          setTypeForm({ ...typeForm, code: e.target.value.toUpperCase() })
                        }
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Base Max Guests</label>
                      <input
                        type="number"
                        min={1}
                        className="form-control form-control-sm"
                        value={typeForm.baseMaxGuests}
                        onChange={(e) =>
                          setTypeForm({ ...typeForm, baseMaxGuests: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Max Extra Guests</label>
                      <input
                        type="number"
                        min={0}
                        className="form-control form-control-sm"
                        value={typeForm.maxExtraGuests}
                        onChange={(e) =>
                          setTypeForm({ ...typeForm, maxExtraGuests: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Description</label>
                      <textarea
                        rows={2}
                        className="form-control form-control-sm"
                        value={typeForm.description}
                        onChange={(e) => setTypeForm({ ...typeForm, description: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowTypeModal(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary">
                    Save Room Type
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Room Block Modal */}
      {showBlockModal && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleCreateBlock}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">Block Room for Maintenance / Hold</h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowBlockModal(false)}
                  />
                </div>
                <div className="modal-body">
                  <div className="row g-2">
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Room</label>
                      <select
                        className="form-select form-select-sm"
                        value={blockForm.roomId}
                        onChange={(e) => setBlockForm({ ...blockForm, roomId: e.target.value })}
                      >
                        {rooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            Room {r.roomNumber} ({r.roomType?.name})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Block Type</label>
                      <select
                        className="form-select form-select-sm"
                        value={blockForm.blockType}
                        onChange={(e) => setBlockForm({ ...blockForm, blockType: e.target.value })}
                      >
                        <option value="MAINTENANCE">MAINTENANCE</option>
                        <option value="RENOVATION">RENOVATION</option>
                        <option value="OWNER_HOLD">OWNER_HOLD</option>
                        <option value="OTHER">OTHER</option>
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">Start</label>
                      <input
                        type="datetime-local"
                        className="form-control form-control-sm"
                        required
                        value={blockForm.startAt}
                        onChange={(e) => setBlockForm({ ...blockForm, startAt: e.target.value })}
                      />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold">End</label>
                      <input
                        type="datetime-local"
                        className="form-control form-control-sm"
                        required
                        value={blockForm.endAt}
                        onChange={(e) => setBlockForm({ ...blockForm, endAt: e.target.value })}
                      />
                    </div>
                    <div className="col-12">
                      <label className="form-label small fw-semibold">Reason</label>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        required
                        value={blockForm.reason}
                        onChange={(e) => setBlockForm({ ...blockForm, reason: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowBlockModal(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary">
                    Create Block
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
