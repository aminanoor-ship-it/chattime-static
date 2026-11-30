// Icons: ChatTime uses Lucide icons. This file maps them onto the Lucide set shipped inside react-icons
// so the build works when the lucide-react package is not available. With lucide-react installed it is not used.
import { createElement, forwardRef } from 'react';
import {
  LuActivity,
  LuCircleAlert,
  LuTriangleAlert,
  LuArchive,
  LuArchiveRestore,
  LuArrowDown,
  LuArrowLeft,
  LuArrowRight,
  LuAtSign,
  LuBan,
  LuChartColumn,
  LuBell,
  LuBellOff,
  LuBellRing,
  LuCalendar,
  LuCamera,
  LuCheck,
  LuCheckCheck,
  LuCircleCheck,
  LuChevronDown,
  LuChevronLeft,
  LuChevronRight,
  LuChevronUp,
  LuClock,
  LuCopy,
  LuCrown,
  LuDownload,
  LuExternalLink,
  LuFile,
  LuFileClock,
  LuFileText,
  LuFlag,
  LuHardDrive,
  LuHeart,
  LuImage,
  LuInfo,
  LuKeyRound,
  LuLink2,
  LuLock,
  LuLogOut,
  LuMail,
  LuMailCheck,
  LuMenu,
  LuMessageSquare,
  LuMessageSquareText,
  LuMessagesSquare,
  LuMic,
  LuMonitor,
  LuEllipsis,
  LuEllipsisVertical,
  LuPanelRight,
  LuPaperclip,
  LuPause,
  LuPencil,
  LuPin,
  LuPinOff,
  LuPlay,
  LuPlus,
  LuReply,
  LuRotateCcw,
  LuSearch,
  LuSend,
  LuSettings,
  LuShield,
  LuShieldAlert,
  LuShieldCheck,
  LuShieldOff,
  LuSmartphone,
  LuSmile,
  LuSmilePlus,
  LuSquarePen,
  LuStar,
  LuTrash2,
  LuUser,
  LuUserCheck,
  LuUserMinus,
  LuUserPlus,
  LuUserRound,
  LuUserX,
  LuUsers,
  LuVolumeX,
  LuWifi,
  LuWifiOff,
  LuX,
} from 'react-icons/lu';

const wrap = (Icon, name) => {
  const Component = forwardRef((props, ref) => createElement(Icon, { size: 24, ref, ...props }));
  Component.displayName = name;
  return Component;
};

export const Activity = wrap(LuActivity, 'Activity');
export const AlertCircle = wrap(LuCircleAlert, 'AlertCircle');
export const AlertTriangle = wrap(LuTriangleAlert, 'AlertTriangle');
export const Archive = wrap(LuArchive, 'Archive');
export const ArchiveRestore = wrap(LuArchiveRestore, 'ArchiveRestore');
export const ArrowDown = wrap(LuArrowDown, 'ArrowDown');
export const ArrowLeft = wrap(LuArrowLeft, 'ArrowLeft');
export const ArrowRight = wrap(LuArrowRight, 'ArrowRight');
export const AtSign = wrap(LuAtSign, 'AtSign');
export const Ban = wrap(LuBan, 'Ban');
export const BarChart3 = wrap(LuChartColumn, 'BarChart3');
export const Bell = wrap(LuBell, 'Bell');
export const BellOff = wrap(LuBellOff, 'BellOff');
export const BellRing = wrap(LuBellRing, 'BellRing');
export const Calendar = wrap(LuCalendar, 'Calendar');
export const Camera = wrap(LuCamera, 'Camera');
export const Check = wrap(LuCheck, 'Check');
export const CheckCheck = wrap(LuCheckCheck, 'CheckCheck');
export const CheckCircle2 = wrap(LuCircleCheck, 'CheckCircle2');
export const ChevronDown = wrap(LuChevronDown, 'ChevronDown');
export const ChevronLeft = wrap(LuChevronLeft, 'ChevronLeft');
export const ChevronRight = wrap(LuChevronRight, 'ChevronRight');
export const ChevronUp = wrap(LuChevronUp, 'ChevronUp');
export const Clock = wrap(LuClock, 'Clock');
export const Copy = wrap(LuCopy, 'Copy');
export const Crown = wrap(LuCrown, 'Crown');
export const Download = wrap(LuDownload, 'Download');
export const ExternalLink = wrap(LuExternalLink, 'ExternalLink');
export const File = wrap(LuFile, 'File');
export const FileClock = wrap(LuFileClock, 'FileClock');
export const FileText = wrap(LuFileText, 'FileText');
export const Flag = wrap(LuFlag, 'Flag');
export const HardDrive = wrap(LuHardDrive, 'HardDrive');
export const Heart = wrap(LuHeart, 'Heart');
export const Image = wrap(LuImage, 'Image');
export const Info = wrap(LuInfo, 'Info');
export const KeyRound = wrap(LuKeyRound, 'KeyRound');
export const Link2 = wrap(LuLink2, 'Link2');
export const Lock = wrap(LuLock, 'Lock');
export const LogOut = wrap(LuLogOut, 'LogOut');
export const Mail = wrap(LuMail, 'Mail');
export const MailCheck = wrap(LuMailCheck, 'MailCheck');
export const Menu = wrap(LuMenu, 'Menu');
export const MessageSquare = wrap(LuMessageSquare, 'MessageSquare');
export const MessageSquareText = wrap(LuMessageSquareText, 'MessageSquareText');
export const MessagesSquare = wrap(LuMessagesSquare, 'MessagesSquare');
export const Mic = wrap(LuMic, 'Mic');
export const Monitor = wrap(LuMonitor, 'Monitor');
export const MoreHorizontal = wrap(LuEllipsis, 'MoreHorizontal');
export const MoreVertical = wrap(LuEllipsisVertical, 'MoreVertical');
export const PanelRight = wrap(LuPanelRight, 'PanelRight');
export const Paperclip = wrap(LuPaperclip, 'Paperclip');
export const Pause = wrap(LuPause, 'Pause');
export const Pencil = wrap(LuPencil, 'Pencil');
export const Pin = wrap(LuPin, 'Pin');
export const PinOff = wrap(LuPinOff, 'PinOff');
export const Play = wrap(LuPlay, 'Play');
export const Plus = wrap(LuPlus, 'Plus');
export const Reply = wrap(LuReply, 'Reply');
export const RotateCcw = wrap(LuRotateCcw, 'RotateCcw');
export const Search = wrap(LuSearch, 'Search');
export const Send = wrap(LuSend, 'Send');
export const Settings = wrap(LuSettings, 'Settings');
export const Shield = wrap(LuShield, 'Shield');
export const ShieldAlert = wrap(LuShieldAlert, 'ShieldAlert');
export const ShieldCheck = wrap(LuShieldCheck, 'ShieldCheck');
export const ShieldOff = wrap(LuShieldOff, 'ShieldOff');
export const Smartphone = wrap(LuSmartphone, 'Smartphone');
export const Smile = wrap(LuSmile, 'Smile');
export const SmilePlus = wrap(LuSmilePlus, 'SmilePlus');
export const SquarePen = wrap(LuSquarePen, 'SquarePen');
export const Star = wrap(LuStar, 'Star');
export const Trash2 = wrap(LuTrash2, 'Trash2');
export const User = wrap(LuUser, 'User');
export const UserCheck = wrap(LuUserCheck, 'UserCheck');
export const UserMinus = wrap(LuUserMinus, 'UserMinus');
export const UserPlus = wrap(LuUserPlus, 'UserPlus');
export const UserRound = wrap(LuUserRound, 'UserRound');
export const UserX = wrap(LuUserX, 'UserX');
export const Users = wrap(LuUsers, 'Users');
export const VolumeX = wrap(LuVolumeX, 'VolumeX');
export const Wifi = wrap(LuWifi, 'Wifi');
export const WifiOff = wrap(LuWifiOff, 'WifiOff');
export const X = wrap(LuX, 'X');
